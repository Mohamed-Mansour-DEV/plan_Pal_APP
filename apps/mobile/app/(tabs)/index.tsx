import { useRouter } from 'expo-router';

import { Button, EmptyState, Page } from '../../src/components/ui';

export default function TodayScreen() {
  const router = useRouter();
  return (
    <Page testID="screen-today">
      <Button label="Add task" onPress={() => router.push('/task/new')} />
      <EmptyState title="Nothing planned for today" next="Add a task to start your day." />
    </Page>
  );
}
