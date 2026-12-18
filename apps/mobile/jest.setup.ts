import { setChoiceStore } from './src/features/subscription/planChoice';

// DC-057: existing screen tests start from an account that already saw the plan choice. Onboarding tests set their own store.
setChoiceStore({ get: async () => 'seen', set: async () => undefined });
