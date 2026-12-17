import { zh_cn_backups_page } from "../zh-CN/backups-page";
import type { LocaleMessageSchema } from "../../types";

export const de_de_backups_page = {
  title: "Projektsicherungen",
  description:
    "Sicherungen liegen außerhalb der Projektdatei und stellen die vollständige .lg wieder her. Vor dem Wiederherstellen wird automatisch eine Sicherung erstellt.",
  fields: {
    directory: "Sicherungsordner",
    count: "Sicherungen",
    empty: "Noch keine Sicherungen.",
    busy: "Beende die aktuelle Aufgabe, bevor du eine Sicherung wiederherstellst.",
    protected: "Geschützt",
    anchor: "Anker",
  },
  action: {
    create: "Jetzt sichern",
    restore: "Wiederherstellen",
  },
  reason: {
    manual: "Manuell",
    scheduled: "Geplant",
    before_restore: "Vor Wiederherstellung",
    before_project_migration: "Vor Aktualisierung",
    before_batch_translation: "Vor Stapelübersetzung",
    before_agent_apply: "Vor Agent-Schreibvorgang",
    unknown: "Unbekannte Herkunft",
  },
  confirm: {
    restore_description:
      "Aktuelles Projekt durch {FILE} ersetzen? Der aktuelle Inhalt wird überschrieben; vorher wird eine Sicherung erstellt.",
  },
  feedback: {
    created: "Sicherung erstellt",
    not_created: "Sicherungen sind deaktiviert; es wurde nichts erstellt.",
    restoring: "Projekt wird wiederhergestellt…",
    restored: "Projekt wiederhergestellt und erneut geöffnet",
  },
} satisfies LocaleMessageSchema<typeof zh_cn_backups_page>;
