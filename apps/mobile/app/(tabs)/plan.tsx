import { EmptyState, Page } from '../../src/components/ui';

/** Phones show the schedule as a day agenda, not a week grid. */
export default function PlanScreen() {
  return (
    <Page testID="screen-plan">
      <EmptyState title="No planned blocks" next="Add tasks, then build a schedule for your week." />
    </Page>
  );
}
