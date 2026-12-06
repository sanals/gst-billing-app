import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TextInput,
  TouchableOpacity,
  Alert,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { StackNavigationProp } from '@react-navigation/stack';
import { RouteProp } from '@react-navigation/native';
import { useTheme } from '../contexts/ThemeContext';
import { Outlet } from '../types/outlet';
import { OutletService } from '../services/OutletService';
import { RootStackParamList } from '../navigation/AppNavigator';

type AddOutletScreenProps = {
  navigation: StackNavigationProp<RootStackParamList, 'AddOutlet'>;
  route: RouteProp<RootStackParamList, 'AddOutlet'>;
};

export default function AddOutletScreen({ navigation, route }: AddOutletScreenProps) {
  const { theme, themeMode } = useTheme();
  const styles = getStyles(theme);
  const outlet = route.params?.outlet;
  const isEditing = !!outlet;

  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [gstNo, setGstNo] = useState('');

  useEffect(() => {
    if (outlet) {
      setName(outlet.name);
      setAddress(outlet.address);
      setGstNo(outlet.gstNo || '');
    }
  }, [outlet]);

  // Blocks a second tap on Save straight away (state only takes effect after a re-render)
  const savingRef = useRef(false);

  const handleSave = async () => {
    if (savingRef.current) {
      return;
    }
    savingRef.current = true;
    let saved = false;
    try {
      saved = await saveOutlet();
    } finally {
      // After a successful save the screen is closing: stay locked so a late tap cannot save again
      if (!saved) {
        savingRef.current = false;
      }
    }
  };

  /** Checks the form and saves. Returns true only when the outlet was stored. */
  const saveOutlet = async (): Promise<boolean> => {
    const trimmedName = name.trim();

    if (!trimmedName) {
      Alert.alert('Error', 'Please enter outlet name');
      return false;
    }

    if (!address.trim()) {
      Alert.alert('Error', 'Please enter outlet address');
      return false;
    }

    try {
      // Warn (do not block) when another outlet already has this name
      const sameName = (value: unknown) =>
        String(value ?? '').trim().toLowerCase() === trimmedName.toLowerCase();
      const nameChanged = !(isEditing && outlet) || !sameName(outlet.name);
      if (nameChanged) {
        const existingOutlets = await OutletService.getOutlets();
        const duplicateName = existingOutlets.some(
          (o) => o && (!outlet || o.id !== outlet.id) && sameName(o.name)
        );
        if (duplicateName) {
          const saveAnyway = await new Promise<boolean>((resolve) => {
            Alert.alert(
              'Duplicate Outlet',
              'An outlet with this name already exists. Save anyway?',
              [
                { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
                { text: 'Save anyway', onPress: () => resolve(true) },
              ],
              { cancelable: false }
            );
          });
          if (!saveAnyway) {
            return false;
          }
        }
      }

      if (isEditing && outlet) {
        await OutletService.updateOutlet(outlet.id, {
          name: trimmedName,
          address: address.trim(),
          gstNo: gstNo.trim() || undefined,
        });
        Alert.alert('Success', 'Outlet updated successfully');
      } else {
        await OutletService.addOutlet({
          name: trimmedName,
          address: address.trim(),
          gstNo: gstNo.trim() || undefined,
        });
        Alert.alert('Success', 'Outlet added successfully');
      }
      navigation.goBack();
      return true;
    } catch (error) {
      console.error('Error saving outlet:', error);
      Alert.alert('Error', 'Failed to save outlet');
      return false;
    }
  };

  return (
    <View style={styles.container}>
      <StatusBar style={themeMode === 'dark' ? 'light' : 'dark'} />

      <ScrollView style={styles.scrollView} contentContainerStyle={styles.content}>
        <View style={styles.form}>
          <Text style={styles.label}>Outlet Name *</Text>
          <TextInput
            style={styles.input}
            value={name}
            onChangeText={setName}
            placeholder="Enter outlet name"
            placeholderTextColor={theme.text.light}
          />

          <Text style={styles.label}>Address *</Text>
          <TextInput
            style={[styles.input, styles.textArea]}
            value={address}
            onChangeText={setAddress}
            placeholder="Enter complete address"
            placeholderTextColor={theme.text.light}
            multiline
            numberOfLines={4}
            textAlignVertical="top"
          />

          <Text style={styles.label}>GST Number (Optional)</Text>
          <TextInput
            style={styles.input}
            value={gstNo}
            onChangeText={setGstNo}
            placeholder="Enter GST number"
            placeholderTextColor={theme.text.light}
            maxLength={15}
            autoCapitalize="characters"
          />

          <TouchableOpacity style={styles.saveButton} onPress={handleSave}>
            <Text style={styles.saveButtonText}>
              {isEditing ? 'Update Outlet' : 'Save Outlet'}
            </Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </View>
  );
}

const getStyles = (theme: any) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.background,
  },
  scrollView: {
    flex: 1,
  },
  content: {
    padding: 20,
    paddingTop: 20,
  },
  form: {
    flex: 1,
  },
  label: {
    fontSize: 16,
    fontWeight: '600',
    color: theme.text.primary,
    marginBottom: 8,
    marginTop: 10,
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
  textArea: {
    height: 100,
    textAlignVertical: 'top',
  },
  saveButton: {
    backgroundColor: theme.primary,
    paddingVertical: 16,
    borderRadius: 8,
    alignItems: 'center',
    marginTop: 30,
  },
  saveButtonText: {
    color: theme.text.inverse,
    fontSize: 18,
    fontWeight: '600',
  },
});

