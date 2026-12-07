# UI design system

Light, Hustoday-inspired primitives for Bingyan. The module is presentation-only:
it has no business logic, navigation, storage or network calls.

```tsx
import {
  Badge,
  Card,
  LargeTitle,
  ListRow,
  PrimaryButton,
  Screen,
  SectionHeader,
} from "@/ui";
```

## Usage

```tsx
<Screen scroll>
  <LargeTitle
    title="Schedule"
    subtitle="Wednesday, 7 December"
    actions={<Badge label="On-device" tone="onDevice" />}
  />

  <SectionHeader title="Today" action={{ label: "See all", onPress: openDay }} />

  <Card padding={0}>
    <ListRow
      icon="book-outline"
      tone="blue"
      title="Cell biology"
      subtitle="09:00 - 10:30"
      onPress={openLecture}
    />
  </Card>

  <PrimaryButton label="Start recording" onPress={start} loading={busy} />
</Screen>
```

- Screens are wrapped in `Screen`, which applies the grouped background,
  safe-area handling and the 20 pt gutter. Set `scroll` for long pages.
- Cards own their padding; pass `padding={0}` when the card only contains
  `ListRow`s so rows can use the full width.
- `BottomTabBar` is router-agnostic. Pass `active` and an `onSelect` callback;
  the screen layer decides where to navigate.
- `PrimaryButton` is always accessible as a button. `disabled` or `loading`
  blocks presses and sets the disabled/busy accessibility state.
- `SegmentedTabs` is controlled: keep `value` in state and update it from
  `onChange`.
- All interactive components expose `accessibilityRole` and labels. Icon-only
  decorative tiles are hidden from screen readers unless given a label.

## Tokens

### Colours

| Token | Value | Use |
| --- | --- | --- |
| `colors.background` | `#F2F2F7` | iOS grouped page background |
| `colors.surface` | `#FFFFFF` | Cards, tab bar, sheets |
| `colors.surfaceMuted` | `#F7F7FA` | Pressed rows, neutral fills |
| `colors.separator` | `#E5E5EA` | Hairlines and outlines |
| `colors.textPrimary` | `#111827` | Headlines and body copy |
| `colors.textSecondary` | `#8E8E93` | Supporting copy, inactive tabs |
| `colors.textTertiary` | `#C7C7CC` | Chevrons and placeholders |
| `colors.coral` | `#FF8A80` | Primary action and active tab |
| `colors.coralPressed` | `#FF7A6E` | Primary pressed state |
| `colors.coralSurface` | `#FFE4E1` | Coral icon tiles, danger wash |
| `colors.onCoral` | `#FFFFFF` | Copy on a coral fill |
| `colors.mint` | `#14B8A6` | Mint accent |
| `colors.mintSurface` | `#D1FAE5` | Mint icon-tile wash |
| `colors.blue` | `#3B82F6` | Blue accent |
| `colors.blueSurface` | `#DBEAFE` | Blue icon-tile wash |
| `colors.peach` | `#F97316` | Peach accent |
| `colors.peachSurface` | `#FFEDD5` | Peach icon-tile wash |
| `colors.gray` | `#8E8E93` | Neutral tile foreground |
| `colors.graySurface` | `#F2F2F7` | Neutral tile background |
| `colors.success` | `#16A34A` | Success copy |
| `colors.danger` | `#FF3B30` | Destructive copy |

### Spacing, radii and layout

| Token | Value | Use |
| --- | --- | --- |
| `spacing.xs` | `4` | Hairline gaps |
| `spacing.sm` | `8` | Tight stacks |
| `spacing.md` | `12` | Row gaps |
| `spacing.lg` | `16` | Card padding |
| `spacing.xl` | `20` | Screen gutter |
| `spacing.xxl` | `24` | Section separation |
| `spacing.xxxl` | `32` | Large blocks |
| `radii.sm` | `8` | Small chips |
| `radii.md` | `12` | Inner surfaces |
| `radii.card` | `18` | White cards |
| `radii.tile` | `14` | Icon tiles |
| `radii.button` | `14` | Buttons and inputs |
| `radii.pill` | `999` | Pills and badges |
| `layout.screenPadding` | `20` | Horizontal screen padding |
| `layout.tabBarHeight` | `64` | Tab content height, excluding bottom inset |
| `layout.tabBarIconSize` | `24` | Tab icons |
| `layout.hairline` | platform hairline | Separators |
| `layout.hitSlop` | `8` | Small icon-button touch expansion |

### Typography

| Token | Size / line height | Weight | Use |
| --- | --- | --- | --- |
| `typography.largeTitle` | `34 / 41` | bold | Screen title |
| `typography.title` | `22 / 28` | bold | Modal title |
| `typography.section` | `20 / 25` | bold | Section heading |
| `typography.headline` | `17 / 22` | semibold | Rows and buttons |
| `typography.body` | `16 / 22` | regular | Body copy |
| `typography.caption` | `13 / 18` | regular | Supporting copy |
| `typography.tab` | `11 / 13` | medium | Tab-bar labels |

### Shadow

`shadow` uses `#111827` at 5% opacity, radius 12, offset `0 / 2` and Android
elevation 2. `Card` applies it by default.

## Components

| Component | Purpose |
| --- | --- |
| `Screen` | Safe-area page shell with optional scroll and 20 pt gutter |
| `LargeTitle` | 34 pt header with subtitle and right-side actions |
| `SectionHeader` | Section title with optional trailing action link |
| `Card` | White 18 pt rounded surface with subtle shadow |
| `ListRow` | Icon tile, title, subtitle, right slot or chevron |
| `IconTile` | Pastel rounded square in coral/mint/blue/peach/gray |
| `Pill` | Coral, mint, neutral or outline label |
| `PrimaryButton` | Coral primary, outline secondary or ghost button |
| `SegmentedTabs` | Controlled horizontal tabs with a coral underline |
| `BottomTabBar` | Four-tab bottom navigation with safe-area inset |
| `EmptyState` | Centered icon, copy and optional CTA |
| `Badge` | Tiny status label for on-device, cloud, mock or state |
