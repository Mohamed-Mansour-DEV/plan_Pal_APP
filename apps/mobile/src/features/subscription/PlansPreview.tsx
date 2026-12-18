import Constants from 'expo-constants';
import { useMemo } from 'react';
import { Platform as NativePlatform } from 'react-native';

import { BodyText, Button, MetaText, SectionTitle, Surface } from '../../components/ui';
import { useIdentity } from '../identity/IdentityProvider';
import { createSubscriptionApi } from './api';
import { BENEFITS, deviceStore, parseProductIds } from './model';
import { getPurchaseProvider } from './purchases';
import { useSubscription } from './useSubscription';

/** Onboarding preview: localized store prices and the paid benefits. It sells nothing itself; "See plans" opens the plan screen. */
export function PlansPreview({ onChoose }: { onChoose: () => void }) {
  const { identity } = useIdentity();
  const api = useMemo(() => (identity ? createSubscriptionApi((path, init) => identity.request(path, init)) : null), [identity]);
  const productIds = useMemo(() => parseProductIds((Constants.expoConfig?.extra as { store?: { products?: string | null } } | undefined)?.store?.products), []);
  const sub = useSubscription({ api, provider: getPurchaseProvider(), productIds, device: deviceStore(NativePlatform.OS) });
  return (
    <Surface>
      <SectionTitle>Pro and Pro Plus</SectionTitle>
      <BodyText>{BENEFITS.ai}</BodyText>
      <BodyText>{BENEFITS.voice}</BodyText>
      {sub.plans.length > 0 ? (
        sub.plans.map((plan) => (
          <MetaText key={plan.tier}>
            {[`${plan.name}:`, plan.month ? `${plan.month.priceText} monthly` : null, plan.year ? `${plan.year.priceText} yearly` : null].filter(Boolean).join(' ')}
          </MetaText>
        ))
      ) : (
        <MetaText>Paid plans are not available in this build yet.</MetaText>
      )}
      {sub.plans.length > 0 ? <Button label="See plans" kind="secondary" onPress={onChoose} /> : null}
    </Surface>
  );
}
