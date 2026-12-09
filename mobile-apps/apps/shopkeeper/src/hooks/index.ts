export { useAuth } from '@printelyx/core';
export { useApi, usePaginated, useMutation } from '@printelyx/core';
export { api, ApiError, isAuthError, isRetryable } from '@printelyx/core';

import { useColorScheme as useRNColorScheme } from 'react-native';

/** RN's useColorScheme can return null — coerce to a definite value. */
export function useColorSchemeFallback(): 'light' | 'dark' {
  const s = useRNColorScheme();
  return (s ?? 'light') as 'light' | 'dark';
}
