import { MetaText, Page, SectionTitle, Surface } from '../../src/components/ui';
import type { QuadrantId } from '../../src/theme/tokens';
import { useTheme } from '../../src/theme/useTheme';

const ORDER: readonly QuadrantId[] = ['Q1', 'Q2', 'Q3', 'Q4'];

/** Quadrants stack vertically on phones; labels are always written in text. */
export default function MatrixScreen() {
  const theme = useTheme();
  return (
    <Page testID="screen-matrix">
      {ORDER.map((id) => (
        <Surface key={id} edgeColor={theme.quadrant[id].edgeColor}>
          <SectionTitle>{`${id} · ${theme.quadrant[id].label}`}</SectionTitle>
          <MetaText>No tasks in this quadrant.</MetaText>
        </Surface>
      ))}
    </Page>
  );
}
