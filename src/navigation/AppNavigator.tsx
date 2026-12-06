import React from 'react';
import { NavigationContainer } from '@react-navigation/native';
import { createStackNavigator } from '@react-navigation/stack';

// Import screens
import HomeScreen from '../screens/HomeScreen';
import DetailsScreen from '../screens/DetailsScreen';
import SettingsScreen from '../screens/SettingsScreen';
import ProductsScreen from '../screens/ProductsScreen';
import AddProductScreen from '../screens/AddProductScreen';
import CreateInvoiceScreen from '../screens/CreateInvoiceScreen';
import CreateReceiptScreen from '../screens/CreateReceiptScreen';
import InvoicePreviewScreen from '../screens/InvoicePreviewScreen';
import CompanySettingsScreen from '../screens/CompanySettingsScreen';
import SavedInvoicesScreen from '../screens/SavedInvoicesScreen';
import SavedReceiptsScreen from '../screens/SavedReceiptsScreen';
import OutletsScreen from '../screens/OutletsScreen';
import AddOutletScreen from '../screens/AddOutletScreen';
import StockListScreen from '../screens/StockListScreen';

export type RootStackParamList = {
  Home: undefined;
  Details: undefined;
  Settings: undefined;
  Products: undefined;
  AddProduct: { product?: any; onProductAdded?: () => void };
  CreateInvoice: undefined;
  CreateReceipt: undefined;
  InvoicePreview: { invoice: any };
  CompanySettings: undefined;
  SavedInvoices: undefined;
  SavedReceipts: undefined;
  Outlets: undefined;
  AddOutlet: { outlet?: any };
  StockList: undefined;
};

const Stack = createStackNavigator<RootStackParamList>();

export default function AppNavigator() {
  return (
    <NavigationContainer>
      <Stack.Navigator
        initialRouteName="Home"
        screenOptions={{
          headerStyle: {
            backgroundColor: '#007AFF',
          },
          headerTintColor: '#fff',
          headerTitleStyle: {
            fontWeight: 'bold',
          },
        }}
      >
        <Stack.Screen
          name="Home"
          component={HomeScreen}
          options={{ headerShown: false }}
        />
        <Stack.Screen
          name="Details"
          component={DetailsScreen}
          options={{ headerShown: false }}
        />
        <Stack.Screen
          name="Settings"
          component={SettingsScreen}
          options={{ title: 'Settings' }}
        />
        <Stack.Screen
          name="Products"
          component={ProductsScreen}
          options={{ title: 'Manage Products' }}
        />
        <Stack.Screen
          name="AddProduct"
          component={AddProductScreen}
          options={({ route }) => ({
            title: route.params?.product ? 'Edit Product' : 'Add Product',
          })}
        />
        <Stack.Screen
          name="CreateInvoice"
          component={CreateInvoiceScreen}
          options={{ title: 'Create Invoice' }}
        />
        <Stack.Screen
          name="CreateReceipt"
          component={CreateReceiptScreen}
          options={{ title: 'Create Receipt' }}
        />
        <Stack.Screen
          name="InvoicePreview"
          component={InvoicePreviewScreen}
          options={{ title: 'Invoice Preview' }}
        />
        <Stack.Screen
          name="CompanySettings"
          component={CompanySettingsScreen}
          options={{ title: 'Company Settings' }}
        />
        <Stack.Screen
          name="SavedInvoices"
          component={SavedInvoicesScreen}
          options={{ title: 'Saved Invoices' }}
        />
        <Stack.Screen
          name="SavedReceipts"
          component={SavedReceiptsScreen}
          options={{ title: 'Saved Receipts' }}
        />
        <Stack.Screen
          name="Outlets"
          component={OutletsScreen}
          options={{ title: 'Manage Outlets' }}
        />
        <Stack.Screen
          name="AddOutlet"
          component={AddOutletScreen}
          options={{ title: 'Add Outlet' }}
        />
        <Stack.Screen
          name="StockList"
          component={StockListScreen}
          options={{ title: 'Stock List' }}
        />
      </Stack.Navigator>
    </NavigationContainer>
  );
}

