import React, { useState, useEffect } from 'react';
import {
    View,
    Text,
    StyleSheet,
    FlatList,
    TouchableOpacity,
    Alert,
    ActivityIndicator,
    RefreshControl,
    Linking,
    Platform,
    Modal,
    ScrollView,
    TextInput,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { StackNavigationProp } from '@react-navigation/stack';
import { useTheme } from '../contexts/ThemeContext';
import { PDFService } from '../services/PDFService';
import { ReportService, ReceiptSummary } from '../services/ReportService';
import * as FileSystem from 'expo-file-system/legacy';
import * as IntentLauncher from 'expo-intent-launcher';
import { RootStackParamList } from '../navigation/AppNavigator';
import DateTimePicker from '@react-native-community/datetimepicker';
import { Receipt } from '../types/receipt';
import { ReceiptStorageService } from '../services/ReceiptStorageService';
import { CompanySettingsService } from '../services/CompanySettingsService';
import { linkFilesToRecords, SavedDocument } from '../services/SavedDocuments';

type SavedReceiptsScreenProps = {
    navigation: StackNavigationProp<RootStackParamList, 'SavedReceipts'>;
};

/** A PDF in the receipts folder and/or the stored receipt it belongs to. */
type SavedReceipt = SavedDocument<Receipt>;

type FilterType = 'today' | 'date' | 'month' | 'custom';

export default function SavedReceiptsScreen({ navigation }: SavedReceiptsScreenProps) {
    const { theme, themeMode } = useTheme();
    const styles = getStyles(theme);
    const [receipts, setReceipts] = useState<SavedReceipt[]>([]);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [sharing, setSharing] = useState<string | null>(null);
    const [busyKey, setBusyKey] = useState<string | null>(null); // entry being deleted or re-created
    const [searchQuery, setSearchQuery] = useState('');

    // Summary modal state
    const [showSummaryModal, setShowSummaryModal] = useState(false);
    const [filterType, setFilterType] = useState<FilterType>('today');
    const [selectedDate, setSelectedDate] = useState(new Date());
    const [startDate, setStartDate] = useState(new Date());
    const [endDate, setEndDate] = useState(new Date());
    const [showDatePicker, setShowDatePicker] = useState<'date' | 'start' | 'end' | null>(null);
    const [generatingSummary, setGeneratingSummary] = useState(false);

    // Custom month picker state
    const [selectedMonth, setSelectedMonth] = useState(new Date().getMonth());
    const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());
    const [showMonthPicker, setShowMonthPicker] = useState(false);

    useEffect(() => {
        loadReceipts();
    }, []);

    const loadReceipts = async () => {
        try {
            const files = await PDFService.getSavedReceipts();
            let records: Receipt[] = [];
            try {
                records = await ReceiptStorageService.getAllReceipts();
            } catch (error) {
                console.error('Error loading receipt records:', error);
                Alert.alert(
                    'Error',
                    'The saved receipt records could not be read. The PDF files are listed, but deleting is limited until this works. Please close the app and try again.'
                );
            }
            const receiptList = linkFilesToRecords(
                files.map((info) => ({ uri: info.uri, size: info.size, modificationTime: info.modificationTime })),
                records,
                (receipt) => receipt.fullReceiptNumber
            );
            setReceipts(receiptList);
        } catch (error) {
            console.error('Error loading receipts:', error);
            Alert.alert('Error', 'Failed to load saved receipts');
        } finally {
            setLoading(false);
            setRefreshing(false);
        }
    };

    const handleRefresh = () => {
        setRefreshing(true);
        loadReceipts();
    };

    const handlePreview = async (uri: string) => {
        try {
            if (Platform.OS === 'android') {
                try {
                    let contentUri = uri;
                    try {
                        if (FileSystem.getContentUriAsync) {
                            contentUri = await FileSystem.getContentUriAsync(uri);
                        }
                    } catch (e) {
                        console.log('Using file URI directly');
                    }

                    await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
                        data: contentUri,
                        flags: 1,
                        type: 'application/pdf',
                    });
                } catch (intentError) {
                    console.error('Intent launcher error:', intentError);
                    Alert.alert(
                        'Preview Not Available',
                        'No PDF viewer app found. Would you like to share the PDF instead?',
                        [
                            { text: 'Cancel', style: 'cancel' },
                            { text: 'Share', onPress: () => handleShare(uri, 'Receipt') },
                        ]
                    );
                }
            } else {
                const canOpen = await Linking.canOpenURL(uri);
                if (canOpen) {
                    await Linking.openURL(uri);
                } else {
                    Alert.alert(
                        'Preview Not Available',
                        'Unable to open PDF. Would you like to share it instead?',
                        [
                            { text: 'Cancel', style: 'cancel' },
                            { text: 'Share', onPress: () => handleShare(uri, 'Receipt') },
                        ]
                    );
                }
            }
        } catch (error) {
            console.error('Error previewing receipt:', error);
            Alert.alert(
                'Preview Error',
                'Failed to open PDF. Would you like to share it instead?',
                [
                    { text: 'Cancel', style: 'cancel' },
                    { text: 'Share', onPress: () => handleShare(uri, 'Receipt') },
                ]
            );
        }
    };

    const handleShare = async (uri: string, name: string) => {
        setSharing(uri);
        try {
            await PDFService.sharePDF(uri);
        } catch (error) {
            console.error('Error sharing receipt:', error);
            Alert.alert('Error', 'Failed to share receipt');
        } finally {
            setSharing(null);
        }
    };

    /** Removes only the PDF file. The receipt (if any) stays in summaries. */
    const deletePdfOnly = async (item: SavedReceipt) => {
        if (!item.uri) return;
        setBusyKey(item.key);
        try {
            await PDFService.deletePDF(item.uri);
            if (item.record && item.record.pdfFileName) {
                await ReceiptStorageService.saveReceipt({ ...item.record, pdfFileName: undefined });
            }
            await loadReceipts();
        } catch (error) {
            console.error('Error deleting receipt PDF:', error);
            Alert.alert('Error', 'Failed to delete the PDF');
        } finally {
            setBusyKey(null);
        }
    };

    /** Removes the receipt record (so summaries no longer count it) and its PDF. The number is not reused. */
    const deleteReceipt = async (item: SavedReceipt) => {
        if (!item.record) return;
        setBusyKey(item.key);
        try {
            await ReceiptStorageService.deleteReceipt(item.record.id);
            if (item.uri) {
                await PDFService.deletePDF(item.uri).catch((error) =>
                    console.error('Receipt deleted but the PDF file could not be removed:', error)
                );
            }
            await loadReceipts();
            Alert.alert('Deleted', `Receipt ${item.name} was deleted.`);
        } catch (error) {
            console.error('Error deleting receipt:', error);
            await loadReceipts();
            Alert.alert('Error', `Receipt ${item.name} could not be deleted. Please try again.`);
        } finally {
            setBusyKey(null);
        }
    };

    const handleDelete = (item: SavedReceipt) => {
        if (item.kind === 'summary' || !item.record) {
            Alert.alert(
                item.kind === 'summary' ? 'Delete Summary' : 'Delete Receipt PDF',
                item.kind === 'summary'
                    ? `Delete ${item.name}?`
                    : `No receipt record is stored for ${item.name}, so only the PDF file will be deleted. Summaries are not changed.`,
                [
                    { text: 'Cancel', style: 'cancel' },
                    { text: 'Delete', style: 'destructive', onPress: () => deletePdfOnly(item) },
                ]
            );
            return;
        }

        const receiptText =
            'DELETE RECEIPT: the receipt is removed from receipt summaries. Its number is not used again.';
        if (!item.uri) {
            Alert.alert(`Delete ${item.name}?`, receiptText, [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Delete receipt', style: 'destructive', onPress: () => deleteReceipt(item) },
            ]);
            return;
        }
        Alert.alert(
            `Delete ${item.name}?`,
            `${receiptText}\n\nPDF ONLY: just the PDF file is removed to free space. The receipt stays in summaries.`,
            [
                { text: 'Cancel', style: 'cancel' },
                { text: 'PDF only', onPress: () => deletePdfOnly(item) },
                { text: 'Delete receipt', style: 'destructive', onPress: () => deleteReceipt(item) },
            ]
        );
    };

    /** Makes the PDF again from the stored receipt (after a restore, or after "PDF only"). */
    const handleCreatePdf = async (item: SavedReceipt) => {
        if (!item.record || busyKey) return;
        setBusyKey(item.key);
        try {
            const settings = await CompanySettingsService.getSettingsStrict();
            const path = await PDFService.generateReceiptPDF(item.record, settings);
            await ReceiptStorageService.saveReceipt({ ...item.record, pdfFileName: path.split('/').pop() });
            await loadReceipts();
        } catch (error) {
            console.error('Error creating receipt PDF:', error);
            Alert.alert('Error', 'The PDF could not be created. Please try again.');
        } finally {
            setBusyKey(null);
        }
    };

    const formatDate = (timestamp?: number): string => {
        if (!timestamp) return 'Unknown date';
        const date = new Date(timestamp * 1000);
        return date.toLocaleDateString('en-IN', {
            day: '2-digit',
            month: 'short',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
        });
    };

    const formatFileSize = (bytes?: number): string => {
        if (!bytes) return 'Unknown size';
        if (bytes < 1024) return `${bytes} B`;
        if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
        return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    };

    const formatDateShort = (date: Date): string => {
        return date.toLocaleDateString('en-IN', {
            day: '2-digit',
            month: 'short',
            year: 'numeric',
        });
    };

    const handleGenerateSummary = async () => {
        setGeneratingSummary(true);
        try {
            let receiptsData: any[] = [];
            let summaryStartDate = new Date();
            let summaryEndDate = new Date();

            switch (filterType) {
                case 'today':
                    receiptsData = await ReportService.getTodayReceipts();
                    summaryStartDate = new Date();
                    summaryEndDate = new Date();
                    break;
                case 'date':
                    receiptsData = await ReportService.getReceiptsByDateRange(selectedDate, selectedDate);
                    summaryStartDate = selectedDate;
                    summaryEndDate = selectedDate;
                    break;
                case 'month':
                    // Use the custom month picker values
                    summaryStartDate = new Date(selectedYear, selectedMonth, 1); // First day
                    summaryEndDate = new Date(selectedYear, selectedMonth + 1, 0); // Last day
                    receiptsData = await ReportService.getReceiptsByDateRange(summaryStartDate, summaryEndDate);
                    break;
                case 'custom':
                    receiptsData = await ReportService.getReceiptsByDateRange(startDate, endDate);
                    summaryStartDate = startDate;
                    summaryEndDate = endDate;
                    break;
                default:
                    receiptsData = [];
            }

            const summary = ReportService.calculateSummary(
                receiptsData,
                summaryStartDate,
                summaryEndDate,
                filterType
            );

            const pdfPath = await ReportService.generateSummaryPDF(summary);

            setShowSummaryModal(false);
            loadReceipts(); // Refresh list to show new summary

            // Ask user if they want to share now
            Alert.alert(
                'Summary Generated!',
                `Receipts: ${summary.totalCount}\nTotal: ₹${summary.totalAmount.toFixed(2)}\n\nWould you like to share it now?`,
                [
                    { text: 'Later', style: 'cancel' },
                    {
                        text: 'Share Now',
                        onPress: async () => {
                            try {
                                await ReportService.sharePDF(pdfPath);
                            } catch (e) {
                                console.error('Share error:', e);
                            }
                        }
                    },
                ]
            );
        } catch (error) {
            console.error('Error generating summary:', error);
            Alert.alert('Error', 'Failed to generate summary');
        } finally {
            setGeneratingSummary(false);
        }
    };

    const handleDateChange = (event: any, date?: Date) => {
        if (date) {
            switch (showDatePicker) {
                case 'date':
                    setSelectedDate(date);
                    break;
                case 'start':
                    setStartDate(date);
                    break;
                case 'end':
                    setEndDate(date);
                    break;
            }
        }
        setShowDatePicker(null);
    };

    const renderSummaryModal = () => (
        <Modal
            visible={showSummaryModal}
            animationType="slide"
            transparent={true}
            onRequestClose={() => setShowSummaryModal(false)}
        >
            <View style={styles.modalOverlay}>
                <View style={styles.modalContent}>
                    <Text style={styles.modalTitle}>Generate Summary</Text>

                    {/* Filter Type Selection */}
                    <Text style={styles.sectionLabel}>Select Period</Text>
                    <View style={styles.filterButtons}>
                        {(['today', 'date', 'month', 'custom'] as FilterType[]).map((type) => (
                            <TouchableOpacity
                                key={type}
                                style={[
                                    styles.filterButton,
                                    filterType === type && styles.filterButtonActive,
                                ]}
                                onPress={() => setFilterType(type)}
                            >
                                <Text
                                    style={[
                                        styles.filterButtonText,
                                        filterType === type && styles.filterButtonTextActive,
                                    ]}
                                >
                                    {type === 'today' ? 'Today' :
                                        type === 'date' ? 'Date' :
                                            type === 'month' ? 'Month' : 'Custom'}
                                </Text>
                            </TouchableOpacity>
                        ))}
                    </View>

                    {/* Date Selection based on filter type */}
                    {filterType === 'date' && (
                        <TouchableOpacity
                            style={styles.dateSelector}
                            onPress={() => setShowDatePicker('date')}
                        >
                            <Text style={styles.dateSelectorLabel}>Select Date:</Text>
                            <Text style={styles.dateSelectorValue}>{formatDateShort(selectedDate)}</Text>
                        </TouchableOpacity>
                    )}

                    {filterType === 'month' && (
                        <TouchableOpacity
                            style={styles.dateSelector}
                            onPress={() => setShowMonthPicker(true)}
                        >
                            <Text style={styles.dateSelectorLabel}>Select Month:</Text>
                            <Text style={styles.dateSelectorValue}>
                                {new Date(selectedYear, selectedMonth).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}
                            </Text>
                        </TouchableOpacity>
                    )}

                    {filterType === 'custom' && (
                        <View style={styles.customDateContainer}>
                            <TouchableOpacity
                                style={styles.dateSelector}
                                onPress={() => setShowDatePicker('start')}
                            >
                                <Text style={styles.dateSelectorLabel}>From:</Text>
                                <Text style={styles.dateSelectorValue}>{formatDateShort(startDate)}</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                                style={styles.dateSelector}
                                onPress={() => setShowDatePicker('end')}
                            >
                                <Text style={styles.dateSelectorLabel}>To:</Text>
                                <Text style={styles.dateSelectorValue}>{formatDateShort(endDate)}</Text>
                            </TouchableOpacity>
                        </View>
                    )}

                    {/* Date Picker */}
                    {showDatePicker && (
                        <DateTimePicker
                            value={
                                showDatePicker === 'start' ? startDate :
                                    showDatePicker === 'end' ? endDate : selectedDate
                            }
                            mode="date"
                            display="default"
                            onChange={handleDateChange}
                        />
                    )}

                    {/* Action Buttons */}
                    <View style={styles.modalActions}>
                        <TouchableOpacity
                            style={[styles.modalButton, styles.cancelButton]}
                            onPress={() => setShowSummaryModal(false)}
                        >
                            <Text style={styles.cancelButtonText}>Cancel</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                            style={[styles.modalButton, styles.generateButton]}
                            onPress={handleGenerateSummary}
                            disabled={generatingSummary}
                        >
                            {generatingSummary ? (
                                <ActivityIndicator size="small" color="#fff" />
                            ) : (
                                <Text style={styles.generateButtonText}>Generate PDF</Text>
                            )}
                        </TouchableOpacity>
                    </View>
                </View>
            </View>
        </Modal>
    );

    const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

    const renderMonthPickerModal = () => (
        <Modal
            visible={showMonthPicker}
            animationType="fade"
            transparent={true}
            onRequestClose={() => setShowMonthPicker(false)}
        >
            <View style={styles.modalOverlay}>
                <View style={styles.monthPickerContent}>
                    <Text style={styles.modalTitle}>Select Month</Text>

                    {/* Year Selector */}
                    <View style={styles.yearSelector}>
                        <TouchableOpacity
                            style={styles.yearButton}
                            onPress={() => setSelectedYear(y => y - 1)}
                        >
                            <Text style={styles.yearButtonText}>◀</Text>
                        </TouchableOpacity>
                        <Text style={styles.yearText}>{selectedYear}</Text>
                        <TouchableOpacity
                            style={styles.yearButton}
                            onPress={() => setSelectedYear(y => y + 1)}
                        >
                            <Text style={styles.yearButtonText}>▶</Text>
                        </TouchableOpacity>
                    </View>

                    {/* Month Grid */}
                    <View style={styles.monthGrid}>
                        {MONTHS.map((month, index) => (
                            <TouchableOpacity
                                key={month}
                                style={[
                                    styles.monthItem,
                                    selectedMonth === index && styles.monthItemActive,
                                ]}
                                onPress={() => setSelectedMonth(index)}
                            >
                                <Text style={[
                                    styles.monthItemText,
                                    selectedMonth === index && styles.monthItemTextActive,
                                ]}>
                                    {month}
                                </Text>
                            </TouchableOpacity>
                        ))}
                    </View>

                    {/* Action Buttons */}
                    <View style={styles.modalActions}>
                        <TouchableOpacity
                            style={[styles.modalButton, styles.cancelButton]}
                            onPress={() => setShowMonthPicker(false)}
                        >
                            <Text style={styles.cancelButtonText}>Cancel</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                            style={[styles.modalButton, styles.generateButton]}
                            onPress={() => setShowMonthPicker(false)}
                        >
                            <Text style={styles.generateButtonText}>Select</Text>
                        </TouchableOpacity>
                    </View>
                </View>
            </View>
        </Modal>
    );

    if (loading) {
        return (
            <View style={styles.centerContainer}>
                <ActivityIndicator size="large" color={theme.primary} />
                <Text style={styles.loadingText}>Loading saved receipts...</Text>
            </View>
        );
    }

    return (
        <View style={styles.container}>
            <StatusBar style={themeMode === 'dark' ? 'light' : 'dark'} />

            {/* Summary Button */}
            <TouchableOpacity
                style={styles.summaryButton}
                onPress={() => setShowSummaryModal(true)}
            >
                <Text style={styles.summaryButtonText}>📊 Generate Summary</Text>
            </TouchableOpacity>

            <View style={styles.searchContainer}>
                <Text style={styles.searchIcon}>🔍</Text>
                <TextInput
                    style={styles.searchInput}
                    placeholder="Search receipts..."
                    placeholderTextColor={theme.text.light}
                    value={searchQuery}
                    onChangeText={setSearchQuery}
                    autoCorrect={false}
                />
                {searchQuery.length > 0 && (
                    <TouchableOpacity onPress={() => setSearchQuery('')} style={styles.clearButton}>
                        <Text style={styles.clearButtonText}>✕</Text>
                    </TouchableOpacity>
                )}
            </View>

            {(() => {
                const filteredReceipts = receipts.filter((r) => {
                    if (!searchQuery.trim()) return true;
                    const q = searchQuery.trim().toLowerCase();
                    return (
                        r.name.toLowerCase().includes(q) ||
                        (r.record?.payeeName || '').toLowerCase().includes(q)
                    );
                });

                if (receipts.length === 0) {
                    return (
                        <View style={styles.emptyContainer}>
                            <Text style={styles.emptyText}>No saved receipts</Text>
                            <Text style={styles.emptySubtext}>
                                Generated receipts will be saved here automatically
                            </Text>
                            <TouchableOpacity style={styles.refreshButton} onPress={handleRefresh}>
                                <Text style={styles.refreshButtonText}>Refresh</Text>
                            </TouchableOpacity>
                        </View>
                    );
                }

                return (
                    <FlatList
                        data={filteredReceipts}
                        keyExtractor={(item) => item.key}
                        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} />}
                        renderItem={({ item }) => {
                            const uri = item.uri;
                            const busy = busyKey === item.key;
                            return (
                                <View style={styles.card}>
                                    <View style={styles.info}>
                                        <Text style={styles.name}>{item.name}</Text>
                                        {item.record && (
                                            <Text style={styles.date}>
                                                {item.record.payeeName}  •  ₹{Number(item.record.amount || 0).toFixed(2)}
                                            </Text>
                                        )}
                                        <Text style={styles.date}>{formatDate(item.modificationTime)}</Text>
                                        <Text style={styles.size}>
                                            {uri ? formatFileSize(item.size) : 'No PDF on this phone'}
                                        </Text>
                                    </View>
                                    <View style={styles.actions}>
                                        {uri ? (
                                            <>
                                                <TouchableOpacity
                                                    style={[styles.actionBtn, styles.previewBtn]}
                                                    onPress={() => handlePreview(uri)}
                                                    disabled={busy}
                                                >
                                                    <Text style={styles.actionText}>Preview</Text>
                                                </TouchableOpacity>
                                                <TouchableOpacity
                                                    style={[styles.actionBtn, styles.shareBtn]}
                                                    onPress={() => handleShare(uri, item.name)}
                                                    disabled={busy || sharing === uri}
                                                >
                                                    {sharing === uri ? (
                                                        <ActivityIndicator size="small" color="#fff" />
                                                    ) : (
                                                        <Text style={styles.actionText}>Share</Text>
                                                    )}
                                                </TouchableOpacity>
                                            </>
                                        ) : (
                                            <TouchableOpacity
                                                style={[styles.actionBtn, styles.previewBtn]}
                                                onPress={() => handleCreatePdf(item)}
                                                disabled={busy}
                                            >
                                                {busy ? (
                                                    <ActivityIndicator size="small" color="#fff" />
                                                ) : (
                                                    <Text style={styles.actionText}>Create PDF</Text>
                                                )}
                                            </TouchableOpacity>
                                        )}
                                        <TouchableOpacity
                                            style={[styles.actionBtn, styles.deleteBtn]}
                                            onPress={() => handleDelete(item)}
                                            disabled={busy}
                                        >
                                            <Text style={styles.actionText}>Delete</Text>
                                        </TouchableOpacity>
                                    </View>
                                </View>
                            );
                        }}
                        contentContainerStyle={styles.list}
                        ListEmptyComponent={
                            <Text style={styles.noResultsText}>No receipts match your search</Text>
                        }
                    />
                );
            })()}

            {renderSummaryModal()}
            {renderMonthPickerModal()}
        </View>
    );
}

const getStyles = (theme: any) => StyleSheet.create({
    container: { flex: 1, backgroundColor: theme.background },
    centerContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 20, backgroundColor: theme.background },
    loadingText: { marginTop: 10, fontSize: 16, color: theme.text.secondary },
    emptyContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 20 },
    emptyText: { fontSize: 20, fontWeight: 'bold', color: theme.text.primary, marginBottom: 10 },
    emptySubtext: { fontSize: 14, color: theme.text.secondary, textAlign: 'center', marginBottom: 20 },
    refreshButton: { backgroundColor: theme.primary, paddingVertical: 12, paddingHorizontal: 24, borderRadius: 8 },
    refreshButtonText: { color: theme.text.inverse, fontSize: 16, fontWeight: '600' },
    summaryButton: {
        backgroundColor: theme.primary,
        marginHorizontal: 16,
        marginTop: 16,
        marginBottom: 8,
        paddingVertical: 14,
        borderRadius: 10,
        alignItems: 'center',
    },
    summaryButtonText: { color: theme.text.inverse, fontSize: 16, fontWeight: '600' },
    list: { padding: 16, paddingTop: 8 },
    card: {
        backgroundColor: theme.surface,
        borderRadius: 12,
        padding: 16,
        marginBottom: 12,
        shadowColor: theme.card.shadow,
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.1,
        shadowRadius: 4,
        elevation: 3,
    },
    info: { marginBottom: 12 },
    name: { fontSize: 18, fontWeight: 'bold', color: theme.text.primary, marginBottom: 4 },
    date: { fontSize: 14, color: theme.text.secondary, marginBottom: 2 },
    size: { fontSize: 12, color: theme.text.secondary },
    actions: { flexDirection: 'row', gap: 8 },
    actionBtn: { flex: 1, paddingVertical: 10, paddingHorizontal: 12, borderRadius: 8, alignItems: 'center' },
    previewBtn: { backgroundColor: theme.success },
    shareBtn: { backgroundColor: theme.primary },
    deleteBtn: { backgroundColor: theme.error },
    actionText: { color: theme.text.inverse, fontSize: 14, fontWeight: '600' },

    // Modal styles
    modalOverlay: {
        flex: 1,
        backgroundColor: 'rgba(0,0,0,0.5)',
        justifyContent: 'center',
        alignItems: 'center',
    },
    modalContent: {
        backgroundColor: theme.surface,
        borderRadius: 16,
        padding: 24,
        width: '90%',
        maxWidth: 400,
    },
    modalTitle: {
        fontSize: 20,
        fontWeight: 'bold',
        color: theme.text.primary,
        textAlign: 'center',
        marginBottom: 20,
    },
    sectionLabel: {
        fontSize: 14,
        fontWeight: '600',
        color: theme.text.secondary,
        marginBottom: 10,
    },
    filterButtons: {
        flexDirection: 'row',
        gap: 8,
        marginBottom: 20,
    },
    filterButton: {
        flex: 1,
        paddingVertical: 10,
        paddingHorizontal: 8,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.border,
        alignItems: 'center',
    },
    filterButtonActive: {
        backgroundColor: theme.primary,
        borderColor: theme.primary,
    },
    filterButtonText: {
        fontSize: 13,
        color: theme.text.primary,
        fontWeight: '500',
    },
    filterButtonTextActive: {
        color: theme.text.inverse,
    },
    dateSelector: {
        backgroundColor: theme.background,
        padding: 16,
        borderRadius: 10,
        marginBottom: 12,
    },
    dateSelectorLabel: {
        fontSize: 12,
        color: theme.text.secondary,
        marginBottom: 4,
    },
    dateSelectorValue: {
        fontSize: 16,
        color: theme.text.primary,
        fontWeight: '600',
    },
    customDateContainer: {
        gap: 8,
    },
    modalActions: {
        flexDirection: 'row',
        gap: 12,
        marginTop: 20,
    },
    modalButton: {
        flex: 1,
        paddingVertical: 14,
        borderRadius: 10,
        alignItems: 'center',
    },
    cancelButton: {
        backgroundColor: theme.background,
        borderWidth: 1,
        borderColor: theme.border,
    },
    cancelButtonText: {
        color: theme.text.primary,
        fontSize: 16,
        fontWeight: '600',
    },
    generateButton: {
        backgroundColor: theme.primary,
    },
    generateButtonText: {
        color: theme.text.inverse,
        fontSize: 16,
        fontWeight: '600',
    },

    // Month Picker Modal Styles
    monthPickerContent: {
        backgroundColor: theme.surface,
        borderRadius: 16,
        padding: 24,
        width: '90%',
        maxWidth: 360,
    },
    yearSelector: {
        flexDirection: 'row',
        justifyContent: 'center',
        alignItems: 'center',
        gap: 20,
        marginBottom: 20,
    },
    yearButton: {
        padding: 10,
        borderRadius: 8,
        backgroundColor: theme.background,
    },
    yearButtonText: {
        fontSize: 18,
        color: theme.primary,
        fontWeight: '600',
    },
    yearText: {
        fontSize: 20,
        fontWeight: 'bold',
        color: theme.text.primary,
        minWidth: 60,
        textAlign: 'center',
    },
    monthGrid: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 8,
        marginBottom: 10,
    },
    monthItem: {
        width: '30%',
        paddingVertical: 12,
        borderRadius: 8,
        alignItems: 'center',
        backgroundColor: theme.background,
        borderWidth: 1,
        borderColor: theme.border,
    },
    monthItemActive: {
        backgroundColor: theme.primary,
        borderColor: theme.primary,
    },
    monthItemText: {
        fontSize: 14,
        color: theme.text.primary,
        fontWeight: '500',
    },
    monthItemTextActive: {
        color: theme.text.inverse,
    },
    searchContainer: {
        flexDirection: 'row',
        alignItems: 'center',
        marginHorizontal: 16,
        marginBottom: 8,
        paddingHorizontal: 12,
        backgroundColor: theme.background,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: theme.border,
    },
    searchIcon: {
        fontSize: 16,
        marginRight: 8,
    },
    searchInput: {
        flex: 1,
        paddingVertical: 10,
        fontSize: 15,
        color: theme.text.primary,
    },
    clearButton: {
        padding: 6,
    },
    clearButtonText: {
        fontSize: 16,
        color: theme.text.secondary,
        fontWeight: '600',
    },
    noResultsText: {
        textAlign: 'center',
        marginTop: 50,
        fontSize: 16,
        color: theme.text.secondary,
    },
});
