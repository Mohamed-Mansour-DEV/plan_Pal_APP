import { Platform, useColorScheme } from 'react-native';

import { createNativeTheme, type NativeTheme } from './tokens';

/** Theme for the current system appearance and platform. */
export function useTheme(): NativeTheme {
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  return createNativeTheme(scheme, Platform.OS === 'ios' ? 'ios' : 'android');
}
