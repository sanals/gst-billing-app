import React, { useState, useCallback, useRef, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  Alert,
  TextInput,
  ActivityIndicator,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../contexts/ThemeContext';
import { Product } from '../types/product';
import { StorageService } from '../services/StorageService';
import { CompanySettingsService } from '../services/CompanySettingsService';
import { StockReportService, StockRow } from '../services/StockReportService';

const LOW_STOCK_THRESHOLD = 10; // same threshold the Products screen uses

const StockListScreen = () => {
  const { theme, themeMode } = useTheme();
  const insets = useSafeAreaInsets();
  const styles = getStyles(theme, insets.bottom);
  const [products, setProducts] = useState<Product[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [isSharing, setIsSharing] = useState(false);
  const sharingRef = useRef(false); // blocks a second tap before the button re-renders as disabled

  // Reload every time the screen is shown, so the numbers are current after a sale or an edit.
  useFocusEffect(
    useCallback(() => {
      let active = true;
      StorageService.getProducts().then((data) => {
        if (active) setProducts(data);
      });
      return () => {
        active = false;
      };
    }, [])
  );

  const rows = useMemo(() => StockReportService.getStockRows(products), [products]);

  const visibleRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) => r.name.toLowerCase().includes(q));
  }, [rows, searchQuery]);

  const outOfStockCount = rows.filter((r) => r.quantity <= 0).length;
  // Always the whole stock, also while a search is narrowing the list.
  const totalValue = useMemo(() => StockReportService.getTotalValue(rows), [rows]);

  const handleShare = async () => {
    if (sharingRef.current) return;
    if (rows.length === 0) {
      Alert.alert('Nothing to share', 'Add products first to share a stock list.');
      return;
    }
    sharingRef.current = true;
    setIsSharing(true);
    try {
      // Read fresh data so the PDF never shows older numbers than the phone has stored.
      const latest = await StorageService.getProducts();
      setProducts(latest);
      const settings = await CompanySettingsService.getSettings();
      const uri = await StockReportService.generateStockListPDF(latest, settings?.name || '');
      await StockReportService.sharePDF(uri);
    } catch (error) {
      console.error('StockListScreen: share failed', error);
      Alert.alert('Could not share', 'The stock list PDF could not be created. Please try again.');
    } finally {
      sharingRef.current = false;
      setIsSharing(false);
    }
  };

  const renderRow = ({ item }: { item: StockRow }) => {
    const isOut = item.quantity <= 0;
    const isLow = !isOut && item.quantity < LOW_STOCK_THRESHOLD;
    const color = isOut ? theme.error : isLow ? theme.warning || '#FF9800' : theme.text.primary;

    return (
      <View style={styles.row}>
        <View style={styles.nameColumn}>
          <Text style={styles.itemName}>{item.name}</Text>
          {isOut && <Text style={[styles.tag, { color: theme.error }]}>Out of stock</Text>}
          {isLow && <Text style={[styles.tag, { color: theme.warning || '#FF9800' }]}>Low stock</Text>}
        </View>
        <Text style={[styles.cell, styles.priceColumn]} numberOfLines={1} adjustsFontSizeToFit>
          {StockReportService.formatMoney(item.price)}
        </Text>
        <View style={styles.qtyColumn}>
          <Text style={[styles.quantity, { color }]} numberOfLines={1} adjustsFontSizeToFit>
            {StockReportService.formatQuantity(item.quantity)}
          </Text>
          {item.unit ? <Text style={styles.unit} numberOfLines={1}>{item.unit}</Text> : null}
        </View>
        <Text
          style={[styles.cell, styles.valueColumn, styles.value, isOut && { color: theme.error }]}
          numberOfLines={1}
          adjustsFontSizeToFit
        >
          {StockReportService.formatMoney(item.value)}
        </Text>
      </View>
    );
  };

  return (
    <View style={styles.container}>
      <StatusBar style={themeMode === 'dark' ? 'light' : 'dark'} />

      <View style={styles.searchContainer}>
        <Text style={styles.searchIcon}>🔍</Text>
        <TextInput
          style={styles.searchInput}
          placeholder="Search items..."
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

      {rows.length > 0 && (
        <View style={styles.summaryBar}>
          <Text style={styles.summaryText}>
            {rows.length} {rows.length === 1 ? 'item' : 'items'}
            {outOfStockCount > 0 ? `  •  ${outOfStockCount} out of stock` : ''}
          </Text>
          <Text style={styles.summaryText}>Prices before GST</Text>
        </View>
      )}

      {rows.length > 0 && (
        <View style={styles.headerRow}>
          <Text style={[styles.headerText, styles.nameColumn]}>Item</Text>
          <Text style={[styles.headerText, styles.priceColumn]}>Price (₹)</Text>
          <Text style={[styles.headerText, styles.qtyColumn]}>Qty</Text>
          <Text style={[styles.headerText, styles.valueColumn]}>Stock value (₹)</Text>
        </View>
      )}

      <FlatList
        data={visibleRows}
        renderItem={renderRow}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.listContent}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          <Text style={styles.emptyText}>
            {searchQuery.trim() ? 'No items match your search' : 'No products added yet'}
          </Text>
        }
      />

      <View style={styles.footer}>
        {rows.length > 0 && (
          <View style={styles.totalRow}>
            <Text style={styles.totalLabel}>Total stock value</Text>
            <Text style={styles.totalAmount}>₹ {StockReportService.formatMoney(totalValue)}</Text>
          </View>
        )}
        <TouchableOpacity
          style={[styles.shareButton, (isSharing || rows.length === 0) && styles.shareButtonDisabled]}
          onPress={handleShare}
          disabled={isSharing || rows.length === 0}
          activeOpacity={0.8}
        >
          {isSharing ? (
            <ActivityIndicator color={theme.text.inverse} />
          ) : (
            <Text style={styles.shareButtonText}>Share as PDF</Text>
          )}
        </TouchableOpacity>
      </View>
    </View>
  );
};

const getStyles = (theme: any, bottomInset: number = 0) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.background,
  },
  searchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 15,
    marginTop: 15,
    paddingHorizontal: 12,
    backgroundColor: theme.input?.background || theme.surface,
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
  summaryBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginHorizontal: 15,
    marginTop: 14,
    paddingHorizontal: 15,
  },
  summaryText: {
    fontSize: 13,
    color: theme.text.secondary,
  },
  listContent: {
    paddingBottom: 20,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    marginHorizontal: 10,
    marginTop: 10,
    paddingHorizontal: 10,
    paddingBottom: 6,
    borderBottomWidth: 1,
    borderBottomColor: theme.border,
  },
  headerText: {
    fontSize: 12,
    fontWeight: '700',
    color: theme.text.secondary,
  },
  // Column widths, shared by the header and every row so they line up.
  nameColumn: {
    flex: 1,
    paddingRight: 6,
  },
  priceColumn: {
    width: 70,
    textAlign: 'right',
  },
  qtyColumn: {
    width: 58,
    alignItems: 'flex-end',
    textAlign: 'right',
  },
  valueColumn: {
    width: 92,
    textAlign: 'right',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 10,
    marginHorizontal: 10,
    marginTop: 8,
    backgroundColor: theme.card.background,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.border,
  },
  itemName: {
    fontSize: 15,
    fontWeight: '600',
    color: theme.text.primary,
  },
  cell: {
    fontSize: 14,
    color: theme.text.primary,
  },
  value: {
    fontWeight: '700',
  },
  tag: {
    marginTop: 3,
    fontSize: 12,
    fontWeight: '600',
    fontStyle: 'italic',
  },
  quantity: {
    fontSize: 16,
    fontWeight: '700',
    textAlign: 'right',
  },
  unit: {
    fontSize: 11,
    color: theme.text.secondary,
    textAlign: 'right',
  },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 5,
    paddingBottom: 10,
  },
  totalLabel: {
    fontSize: 15,
    fontWeight: '600',
    color: theme.text.secondary,
  },
  totalAmount: {
    fontSize: 18,
    fontWeight: '700',
    color: theme.text.primary,
  },
  emptyText: {
    textAlign: 'center',
    marginTop: 50,
    fontSize: 16,
    color: theme.text.secondary,
  },
  footer: {
    paddingHorizontal: 15,
    paddingTop: 10,
    paddingBottom: 12 + bottomInset,
    backgroundColor: theme.background,
    borderTopWidth: 1,
    borderTopColor: theme.border,
  },
  shareButton: {
    backgroundColor: theme.primary,
    paddingVertical: 15,
    borderRadius: 10,
    alignItems: 'center',
  },
  shareButtonDisabled: {
    opacity: 0.5,
  },
  shareButtonText: {
    color: theme.text.inverse,
    fontSize: 16,
    fontWeight: '600',
  },
});

export default StockListScreen;
