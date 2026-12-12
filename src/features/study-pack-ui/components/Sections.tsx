import { tr, useUiLanguage } from "@/features/recordit/i18n";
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
  useUiLanguage();
  return (
    <View style={styles.list}>
      {title !== undefined ? (
        <Text accessibilityRole="header" style={styles.title}>
          {title}
        </Text>
      ) : null}
      {notes.length === 0 ? (
        <Text style={styles.empty}>{tr(emptyText)}</Text>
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
                <Pill label={tr(note.date)} size="sm" />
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
  useUiLanguage();
  return (
    <Card testID="pack-important" style={styles.card}>
      <SectionHeader title={tr("Important")} style={styles.header} />
      <View style={styles.lists}>
        <NoteList
          title={tr("Homework")}
          notes={important.homework}
          emptyText={tr("No homework was mentioned.")}
          segmentTimes={segmentTimes}
          onCitationPress={onCitationPress}
        />
        <NoteList
          title={tr("Exams")}
          notes={important.exams}
          emptyText={tr("No exams were announced.")}
          segmentTimes={segmentTimes}
          onCitationPress={onCitationPress}
        />
        <NoteList
          title={tr("Highlighted topics")}
          notes={important.highlighted}
          emptyText={tr("No highlighted topics were signalled.")}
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
  useUiLanguage();
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{tr(label)}</Text>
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
  useUiLanguage();
  return (
    <Card testID="pack-class-content" style={styles.card}>
      <SectionHeader title={tr("Class content")} style={styles.header} />
      <View style={styles.lists}>
        <LabeledText label={tr("Topic")} value={classContent.topic} />
        <LabeledText label={tr("Summary")} value={classContent.summary} />
        <NoteList
          title={tr("Key points")}
          notes={classContent.keyPoints}
          emptyText={tr("No key points were found.")}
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
  useUiLanguage();
  return (
    <Card testID="pack-extra" style={styles.card}>
      <SectionHeader title={tr("Extra")} style={styles.header} />
      <NoteList
        notes={extra}
        emptyText={tr("Nothing outside the class content.")}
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
