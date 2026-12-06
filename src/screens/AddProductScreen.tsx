import React, { useState, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Alert,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useTheme } from '../contexts/ThemeContext';
import { StorageService } from '../services/StorageService';
import { Product } from '../types/product';
import { sanitizeDecimalText, parseAmount } from '../utils/numberInput';

const GST_RATES = [0, 5, 12, 18, 28];
const UNITS = ['Pcs', 'Kg', 'Ltr', 'Box'];

// Decimal places that can be typed. Quantities on invoices can be fractions (2.5 Kg),
// so stock can be a fraction too.
const PRICE_DECIMALS = 4;
const STOCK_DECIMALS = 3;

/** A stored number as the text to show in its field ('' when there is no usable number). */
const numberToFieldText = (value: unknown, maxDecimals: number): string => {
  if (value === null || value === undefined || value === '') return '';
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return '';
  const factor = Math.pow(10, maxDecimals);
  // Rounding removes floating point dust such as 7.300000000000001
  return String(Math.round(n * factor) / factor);
};

const sameName = (a: unknown, b: unknown): boolean =>
  String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();

/** A question with two buttons. Resolves true only when the second (go ahead) button is tapped. */
const ask = (title: string, message: string, cancelText: string, confirmText: string): Promise<boolean> =>
  new Promise((resolve) => {
    Alert.alert(
      title,
      message,
      [
        { text: cancelText, style: 'cancel', onPress: () => resolve(false) },
        { text: confirmText, onPress: () => resolve(true) },
      ],
      { cancelable: false }
    );
  });

const AddProductScreen = ({ navigation, route }: any) => {
  const { theme, themeMode } = useTheme();
  const styles = getStyles(theme);

  const editingProduct = route.params?.product;
  const isEditing = !!editingProduct;

  const [name, setName] = useState(editingProduct?.name || '');
  const [hsnCode, setHsnCode] = useState(editingProduct?.hsnCode || '');
  // Price and stock are kept as the TEXT typed; they become numbers only when saving
  const [basePrice, setBasePrice] = useState(
    numberToFieldText(editingProduct?.basePrice, PRICE_DECIMALS)
  );
  // 0 is a real GST rate, so only a missing rate falls back to 18
  const [gstRate, setGstRate] = useState<number>(editingProduct?.gstRate ?? 18);
  const [unit, setUnit] = useState(editingProduct?.unit || 'Pcs');
  const [stock, setStock] = useState(
    numberToFieldText(editingProduct?.stock, STOCK_DECIMALS)
  );

  // Blocks a second tap on Save straight away (state only takes effect after a re-render)
  const savingRef = useRef(false);

  const handleBasePriceChange = (value: string) => {
    setBasePrice(sanitizeDecimalText(value, PRICE_DECIMALS));
  };

  const handleStockChange = (value: string) => {
    setStock(sanitizeDecimalText(value, STOCK_DECIMALS));
  };

  const handleSave = async () => {
    if (savingRef.current) {
      return;
    }
    savingRef.current = true;
    let saved = false;
    try {
      saved = await saveProduct();
    } finally {
      // After a successful save the screen is closing: stay locked so a late tap cannot save again
      if (!saved) {
        savingRef.current = false;
      }
    }
  };

  /** Checks the form and saves. Returns true only when the product was stored. */
  const saveProduct = async (): Promise<boolean> => {
    const trimmedName = name.trim();
    const trimmedHsn = String(hsnCode).trim();

    if (!trimmedName || !trimmedHsn || !basePrice.trim()) {
      Alert.alert('Error', 'Please enter the product name, HSN code and base price.');
      return false;
    }

    const price = parseAmount(basePrice);
    if (Number.isNaN(price)) {
      Alert.alert('Invalid Price', 'Please enter the base price as a number, for example 120 or 12.75. It cannot be negative.');
      return false;
    }

    const stockText = stock.trim();
    const stockValue = stockText === '' ? 0 : parseAmount(stockText);
    if (Number.isNaN(stockValue)) {
      Alert.alert('Invalid Stock', 'Please enter the stock as a number, for example 25 or 2.5. It cannot be negative.');
      return false;
    }

    if (price === 0) {
      const saveFree = await ask(
        'Price Is 0',
        'This product will be saved with a price of ₹0. Is that right?',
        'Change price',
        'Save with ₹0'
      );
      if (!saveFree) {
        return false;
      }
    }

    // Warn about a duplicate product name (skip if editing and name hasn't changed)
    let existingProducts: Product[];
    try {
      existingProducts = await StorageService.getProducts();
    } catch (error) {
      console.error('Error reading products before save:', error);
      Alert.alert('Error', 'The product list could not be read from this phone, so nothing was saved. Please try again.');
      return false;
    }

    const nameChanged = !isEditing || !sameName(trimmedName, editingProduct.name);
    if (nameChanged) {
      const duplicateName = existingProducts.some(
        p => p && (!isEditing || p.id !== editingProduct.id) && sameName(p.name, trimmedName)
      );
      if (duplicateName) {
        const saveAnyway = await ask(
          'Duplicate Product',
          'A product with this name already exists. Save anyway?',
          'Cancel',
          'Save anyway'
        );
        if (!saveAnyway) {
          return false;
        }
      }
    }

    if (stockText === '') {
      const saveWithoutStock = await ask(
        'No Stock Entered',
        'This item will be saved with 0 in stock. It cannot be put on an invoice until stock is added.',
        'Enter stock',
        'Save with 0'
      );
      if (!saveWithoutStock) {
        return false;
      }
    }

    // An edited product keeps its id. A new one gets the time plus a random part
    // (two saves in the same millisecond cannot clash), re-drawn if somehow already in use.
    const newId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    let id: string = isEditing ? editingProduct.id : newId();
    if (!isEditing) {
      while (existingProducts.some(p => p && p.id === id)) {
        id = newId();
      }
    }

    const product: Product = {
      id,
      name: trimmedName,
      hsnCode: trimmedHsn,
      basePrice: price,
      gstRate,
      unit,
      stock: stockValue,
    };

    try {
      if (isEditing) {
        await StorageService.updateProduct(product);
        Alert.alert('Success', 'Product updated successfully');
      } else {
        await StorageService.addProduct(product);
        Alert.alert('Success', 'Product added successfully');
      }
      navigation.goBack();
      return true;
    } catch (error) {
      console.error('Error saving product:', error);
      Alert.alert('Error', `Failed to ${isEditing ? 'update' : 'save'} product`);
      return false;
    }
  };

  return (
    <View style={styles.container}>
      <StatusBar style={themeMode === 'dark' ? 'light' : 'dark'} />
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 90 : 0}
      >
        <ScrollView style={styles.form} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 150 }}>
          <Text style={styles.label}>Product Name *</Text>
          <TextInput
            style={styles.input}
            value={name}
            onChangeText={setName}
            placeholder="Enter product name"
            placeholderTextColor={theme.text.light}
          />

          <Text style={styles.label}>HSN Code *</Text>
          <TextInput
            style={styles.input}
            value={hsnCode}
            onChangeText={setHsnCode}
            placeholder="Enter HSN code"
            placeholderTextColor={theme.text.light}
            keyboardType="numeric"
          />

          <Text style={styles.label}>Base Price *</Text>
          <TextInput
            style={styles.input}
            value={basePrice}
            onChangeText={handleBasePriceChange}
            placeholder="Enter base price"
            placeholderTextColor={theme.text.light}
            keyboardType="decimal-pad"
          />

          <Text style={styles.label}>GST Rate</Text>
          <View style={styles.gstContainer}>
            {GST_RATES.map((rate) => (
              <TouchableOpacity
                key={rate}
                style={[styles.gstButton, gstRate === rate && styles.gstButtonActive]}
                onPress={() => setGstRate(rate)}
              >
                <Text style={[styles.gstText, gstRate === rate && styles.gstTextActive]}>
                  {rate}%
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          <Text style={styles.label}>Unit</Text>
          <View style={styles.gstContainer}>
            {UNITS.map((u) => (
              <TouchableOpacity
                key={u}
                style={[styles.gstButton, unit === u && styles.gstButtonActive]}
                onPress={() => setUnit(u)}
              >
                <Text style={[styles.gstText, unit === u && styles.gstTextActive]}>
                  {u}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          <Text style={styles.label}>{isEditing ? 'Stock' : 'Opening Stock'}</Text>
          <TextInput
            style={styles.input}
            value={stock}
            onChangeText={handleStockChange}
            placeholder="Enter stock quantity"
            placeholderTextColor={theme.text.light}
            keyboardType="decimal-pad"
          />
          <Text style={styles.hintText}>
            An item with 0 in stock cannot be put on an invoice until stock is added
          </Text>

          <TouchableOpacity style={styles.saveButton} onPress={handleSave}>
            <Text style={styles.saveButtonText}>{isEditing ? 'Update Product' : 'Save Product'}</Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
};

const getStyles = (theme: any) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.background,
  },
  form: {
    padding: 20,
  },
  label: {
    fontSize: 16,
    fontWeight: '600',
    color: theme.text.primary,
    marginBottom: 8,
    marginTop: 15,
  },
  input: {
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 8,
    padding: 12,
    fontSize: 16,
    backgroundColor: theme.input.background,
    color: theme.text.primary,
  },
  gstContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  gstButton: {
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.surface,
  },
  gstButtonActive: {
    backgroundColor: theme.primary,
    borderColor: theme.primary,
  },
  gstText: {
    fontSize: 14,
    color: theme.text.primary,
  },
  gstTextActive: {
    color: theme.text.inverse,
    fontWeight: '600',
  },
  saveButton: {
    backgroundColor: theme.primary,
    padding: 15,
    borderRadius: 8,
    alignItems: 'center',
    marginTop: 30,
  },
  saveButtonText: {
    color: theme.text.inverse,
    fontSize: 16,
    fontWeight: '600',
  },
  hintText: {
    fontSize: 12,
    color: theme.text.secondary,
    marginTop: 5,
    fontStyle: 'italic',
  },
});

export default AddProductScreen;

