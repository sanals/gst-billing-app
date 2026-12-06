import { Alert } from 'react-native';

/**
 * A yes/no question as a promise. Resolves false when the user cancels or taps
 * outside the dialog.
 */
export const confirm = (
  title: string,
  message: string,
  okText: string = 'Continue',
  cancelText: string = 'Cancel'
): Promise<boolean> =>
  new Promise((resolve) => {
    Alert.alert(
      title,
      message,
      [
        { text: cancelText, style: 'cancel', onPress: () => resolve(false) },
        { text: okText, onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) }
    );
  });
