import { StyleSheet, Text, View } from "react-native";

import { Card, Pill, SectionHeader, colors, spacing, typography } from "@/ui";

import type {
  CitationTarget,
  StudyPackNoteView,
  StudyPackView,
} from "../types";
import { CitationLink } from "./CitationLink";
import { GlossaryList } from "./GlossaryList";

/** Segment ids of a note in first-occurrence order, each one once. */
function distinctSegmentIds(segmentIds: readonly string[]): readonly string[] {
  return [...new Set(segmentIds)];
}

export interface NoteListProps {
  /**
   * Heading of the list; left out under a card heading that already names it.
   */
  readonly title?: string;
  readonly notes: readonly StudyPackNoteView[];
  readonly emptyText: string;
  /**
   * Start time of each transcript segment, by segment id. The chip of a note
   * shows the time of the first segment it cites, or `Source` when no time
   * is known for that segment.
   */
  readonly segmentTimes?: ReadonlyMap<string, number>;
  readonly onCitationPress: (target: CitationTarget) => void;
}

/**
 * Titled list of study notes, each with its date and one chip for every
 * transcript segment it cites.
 */
export function NoteList({
  title,
  notes,
  emptyText,
  segmentTimes,
  onCitationPress,
}: NoteListProps) {
  return (
    <View style={styles.list}>
      {title !== undefined ? (
        <Text accessibilityRole="header" style={styles.title}>
          {title}
        </Text>
      ) : null}
      {notes.length === 0 ? (
        <Text style={styles.empty}>{emptyText}</Text>
      ) : (
        notes.map((note) => {
          // One chip stands for every segment the note cites: it shows the
          // time of the first and the number of the others.
          const cited = distinctSegmentIds(note.segmentIds);
          const first = cited[0];
          return (
            <View key={note.id} style={styles.note}>
              <Text style={styles.text}>{note.text}</Text>
              {note.date !== undefined ? (
                <Pill label={note.date} size="sm" />
              ) : null}
              <View style={styles.citations}>
                {first === undefined ? null : (
                  <CitationLink
                    segmentId={first}
                    startMs={segmentTimes?.get(first)}
                    additionalCount={cited.length - 1}
                    onPress={onCitationPress}
                  />
                )}
              </View>
            </View>
          );
        })
      )}
    </View>
  );
}

export interface ImportantCardProps {
  readonly important: StudyPackView["important"];
  /** Start time of each transcript segment, by id; passed on to the notes. */
  readonly segmentTimes?: ReadonlyMap<string, number>;
  readonly onCitationPress: (target: CitationTarget) => void;
}

/** Section `important`: homework, exams and the highlighted topics. */
export function ImportantCard({
  important,
  segmentTimes,
  onCitationPress,
}: ImportantCardProps) {
  return (
    <Card testID="pack-important" style={styles.card}>
      <SectionHeader title="Important" style={styles.header} />
      <View style={styles.lists}>
        <NoteList
          title="Homework"
          notes={important.homework}
          emptyText="No homework was mentioned."
          segmentTimes={segmentTimes}
          onCitationPress={onCitationPress}
        />
        <NoteList
          title="Exams"
          notes={important.exams}
          emptyText="No exams were announced."
          segmentTimes={segmentTimes}
          onCitationPress={onCitationPress}
        />
        <NoteList
          title="Highlighted topics"
          notes={important.highlighted}
          emptyText="No highlighted topics were signalled."
          segmentTimes={segmentTimes}
          onCitationPress={onCitationPress}
        />
      </View>
    </Card>
  );
}

interface LabeledTextProps {
  readonly label: string;
  readonly value: string;
}

/** A small caption label with the text it describes. */
function LabeledText({ label, value }: LabeledTextProps) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <Text style={styles.value}>{value}</Text>
    </View>
  );
}

export interface ClassContentCardProps {
  readonly classContent: StudyPackView["classContent"];
  /**
   * Start time of each transcript segment, by id; passed on to the citations.
   */
  readonly segmentTimes?: ReadonlyMap<string, number>;
  readonly onCitationPress: (target: CitationTarget) => void;
}

/** Section `classContent`: topic, summary, key points and glossary. */
export function ClassContentCard({
  classContent,
  segmentTimes,
  onCitationPress,
}: ClassContentCardProps) {
  return (
    <Card testID="pack-class-content" style={styles.card}>
      <SectionHeader title="Class content" style={styles.header} />
      <View style={styles.lists}>
        <LabeledText label="Topic" value={classContent.topic} />
        <LabeledText label="Summary" value={classContent.summary} />
        <NoteList
          title="Key points"
          notes={classContent.keyPoints}
          emptyText="No key points were found."
          segmentTimes={segmentTimes}
          onCitationPress={onCitationPress}
        />
        <GlossaryList
          glossary={classContent.glossary}
          segmentTimes={segmentTimes}
          onCitationPress={onCitationPress}
        />
      </View>
    </Card>
  );
}

export interface ExtraCardProps {
  readonly extra: readonly StudyPackNoteView[];
  /** Start time of each transcript segment, by id; passed on to the notes. */
  readonly segmentTimes?: ReadonlyMap<string, number>;
  readonly onCitationPress: (target: CitationTarget) => void;
}

/** Section `extra`: remarks that are not important for study. */
export function ExtraCard({
  extra,
  segmentTimes,
  onCitationPress,
}: ExtraCardProps) {
  return (
    <Card testID="pack-extra" style={styles.card}>
      <SectionHeader title="Extra" style={styles.header} />
      <NoteList
        notes={extra}
        emptyText="Nothing outside the class content."
        segmentTimes={segmentTimes}
        onCitationPress={onCitationPress}
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: spacing.xs,
  },
  header: {
    paddingBottom: spacing.sm,
    paddingTop: 0,
  },
  lists: {
    gap: spacing.md,
  },
  list: {
    gap: spacing.xs,
  },
  title: {
    ...typography.headline,
    color: colors.textPrimary,
  },
  empty: {
    ...typography.body,
    color: colors.textSecondary,
  },
  note: {
    borderTopColor: colors.separator,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: spacing.xs,
    paddingTop: spacing.md,
  },
  text: {
    ...typography.body,
    color: colors.textPrimary,
    fontSize: 15,
    lineHeight: 21,
  },
  citations: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.sm,
  },
  field: {
    gap: 2,
  },
  label: {
    ...typography.caption,
    color: colors.textTertiary,
    fontWeight: "700",
    letterSpacing: 0.6,
  },
  value: {
    ...typography.body,
    color: colors.textPrimary,
  },
});
