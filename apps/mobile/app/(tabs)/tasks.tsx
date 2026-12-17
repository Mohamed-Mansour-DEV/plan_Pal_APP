import { useRouter } from 'expo-router';

import { Button, EmptyState, Page } from '../../src/components/ui';

export default function TasksScreen() {
  const router = useRouter();
  return (
    <Page testID="screen-tasks">
      <Button label="Add task" onPress={() => router.push('/task/new')} />
      <EmptyState title="No tasks yet" next="Add your first task. It goes to your Inbox list." />
    </Page>
  );
}
