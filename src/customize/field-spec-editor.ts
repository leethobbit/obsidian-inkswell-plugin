/**
 * The fields editor behind Customize → Codex types (`codex-fields` on a type's
 * template note) and Customize → Scene inspector fields (`scene-fields` on the
 * scene template, #52): a reorderable list of label / kind / link-restriction
 * rows, an "Add field…" dialog, and a reset. The caller supplies what differs —
 * which note, which spec key, which keys are reserved, the copy.
 *
 * Cache-lag rule (AGENTS.md gotcha 18): after a write we render from the rows we
 * wrote (`pending`), not the metadata cache, until the cache reports the note
 * re-indexed.
 *
 * Every edit is applied to the rows current when it's saved (pending, else a
 * fresh resolve), never to this render's rows, and one editor's saves run one
 * at a time: a rename saved a moment before "Add field…" (whose dialog closes
 * later, on the old render's closure) must survive it.
 */

import { App, Notice, Setting, TFile } from "obsidian";
import { awaitCacheUpdate, writeTemplateFields } from "../codex/codex-template-io";
import { PLACE_PARENT_TYPES } from "../codex/places";
import { ProfileField } from "../codex/profile-schema";
import { allCategories, categoryDisplayLabel } from "../codex/types";
import { t } from "../i18n";
import { FormModal } from "../lib/form-modal";
import { renderListEditor } from "../lib/list-editor";
import { tryFileOp } from "../lib/notify";
import { confirmDelete } from "../scenes/scene-actions";
import { taggedInput, taggedSelect } from "../views/panel-kit";
import {
  FIELD_KIND_LABELS,
  FieldKind,
  FieldRow,
  isValidNewKey,
  keyFromLabel,
  rowsFromFields,
  rowsToSpec,
} from "./field-spec";
import type { SectionCtx } from "./section";

/** The rows we just wrote per template path, rendered until the cache catches up. */
const pending = new Map<string, FieldRow[]>();

/** Each editor's save queue (by key prefix): one save reads what the last one wrote. */
const queues = new Map<string, Promise<void>>();

/** `ids` order, of the rows in `rows` (any row `ids` doesn't name keeps its place after them). */
function orderRows(rows: readonly FieldRow[], ids: readonly string[]): FieldRow[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const ordered = ids.map((id) => byId.get(id)).filter((r): r is FieldRow => !!r);
  return [...ordered, ...rows.filter((r) => !ids.includes(r.id))];
}

export interface FieldSpecEditorOptions {
  /** Prefix for focus tags and the list editor's keys. */
  keyPrefix: string;
  /** The template note holding the spec, or null when none exists yet. */
  template: TFile | null;
  /** The resolved fields shown when nothing is pending, resolved afresh at each save. */
  fields: () => readonly ProfileField[];
  /** Create the template note on first edit. */
  ensureTemplate: () => Promise<TFile>;
  /** Frontmatter key holding the spec (`codex-fields` / `scene-fields`). */
  specKey: string;
  /** Keys that may not become fields. */
  reserved: ReadonlySet<string>;
  /** The label a key gets when none is written (labels equal to it aren't stored). */
  defaultLabel: (key: string) => string;
  /** Kinds offered, in dropdown order. */
  kinds: readonly FieldKind[];
  emptyText: string;
  /** Shown only when a template exists. */
  reset: { label: string; confirm: string };
  add: {
    /** Description under the Label input. */
    labelDesc: string;
    /** Optional menu of ready-made fields (codex built-ins). */
    catalog?: (taken: ReadonlySet<string>) => { value: string; label: string; field: ProfileField }[];
  };
}

export function renderFieldSpecEditor(body: HTMLElement, ctx: SectionCtx, opts: FieldSpecEditorOptions): void {
  const { app, plugin } = ctx;
  const { template } = opts;
  const held = template ? pending.get(template.path) : undefined;
  const rows = held ?? rowsFromFields([...opts.fields()]);
  const prefix = opts.keyPrefix;

  const write = async (edit: (current: FieldRow[]) => FieldRow[]): Promise<void> => {
    const file = template ?? (await tryFileOp(() => opts.ensureTemplate(), t("customize.fields.createTemplateFailed")));
    if (!file) return;
    const next = edit(pending.get(file.path) ?? rowsFromFields([...opts.fields()]));
    ctx.markSelfWrite(file.path);
    const written = await tryFileOp(
      () => writeTemplateFields(app, file, rowsToSpec(next, opts.defaultLabel), opts.specKey, opts.reserved),
      t("customize.fields.saveFailed")
    );
    if (written === null) return;
    pending.set(file.path, next);
    ctx.rerender();
    void awaitCacheUpdate(app, file).then(() => {
      if (pending.get(file.path) === next) pending.delete(file.path);
      ctx.rerender();
    });
  };
  const save = (edit: (current: FieldRow[]) => FieldRow[]): Promise<void> => {
    const run = (queues.get(prefix) ?? Promise.resolve()).catch(() => undefined).then(() => write(edit));
    queues.set(prefix, run);
    return run;
  };
  const update = (id: string, patch: Partial<FieldRow>): void => {
    void save((cur) => cur.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };
  const types = () => allCategories(plugin.settings.customCategories, plugin.settings.categoryOverrides);

  renderListEditor<FieldRow>(body, {
    items: rows,
    keyPrefix: prefix,
    dragType: "inkswell/customize-fields",
    emptyText: opts.emptyText,
    renderRow(el, row) {
      const label = taggedInput(el, `${prefix}:label:${row.key}`, { type: "text" });
      label.value = row.label;
      label.placeholder = t("customize.fields.labelPlaceholder");
      label.setAttribute("aria-label", t("customize.fields.labelAria", { key: row.key }));
      label.onchange = () => update(row.id, { label: label.value });

      el.createSpan({ cls: "inkswell-customize__key", text: row.key });

      const kind = taggedSelect(el, `${prefix}:kind:${row.key}`, { cls: "dropdown" });
      const kinds = opts.kinds.includes(row.kind) ? opts.kinds : [...opts.kinds, row.kind];
      for (const k of kinds) kind.createEl("option", { text: FIELD_KIND_LABELS[k], value: k });
      kind.value = row.kind;
      kind.setAttribute("aria-label", t("customize.fields.kindAria", { key: row.key }));
      kind.onchange = () => {
        const next = kind.value as FieldKind;
        const patch: Partial<FieldRow> = { kind: next };
        if (next !== "links" && next !== "link") patch.linkCategory = undefined;
        if (next !== "links") patch.labeled = undefined;
        update(row.id, patch);
      };

      if (row.kind === "links" || row.kind === "link") {
        const restrict = taggedSelect(el, `${prefix}:cat:${row.key}`, { cls: "dropdown" });
        restrict.createEl("option", { text: t("customize.fields.anyType"), value: "" });
        const all = types();
        for (const c of all) restrict.createEl("option", { text: categoryDisplayLabel(c), value: c.id });
        // Several types, comma-joined: the place-nesting pair is always offered
        // (#66 — a place inside a World or another Location), and any other
        // stored combination gets an option so it round-trips untouched.
        const labelOf = (id: string) => {
          const def = all.find((c) => c.id === id);
          return def ? categoryDisplayLabel(def) : id;
        };
        const combos = new Set([PLACE_PARENT_TYPES]);
        if (row.linkCategory?.includes(",")) combos.add(row.linkCategory);
        for (const combo of combos) {
          const text = combo
            .split(",")
            .map(labelOf)
            .reduce((first, second) => t("customize.fields.typeEither", { first, second }));
          restrict.createEl("option", { text, value: combo });
        }
        restrict.value = row.linkCategory ?? "";
        restrict.setAttribute("aria-label", t("customize.fields.restrictAria", { key: row.key }));
        restrict.onchange = () => update(row.id, { linkCategory: restrict.value || undefined });
      }
      if (row.kind === "links") {
        const wrap = el.createEl("label", { cls: "inkswell-customize__check" });
        const cb = wrap.createEl("input", { type: "checkbox" });
        cb.checked = !!row.labeled;
        cb.onchange = () => update(row.id, { labeled: cb.checked || undefined });
        wrap.appendText(` ${t("customize.fields.perLinkLabels")}`);
      }
    },
    onReorder: (next) => save((cur) => orderRows(cur, next.map((r) => r.id))),
    onRemove: (item) => save((cur) => cur.filter((r) => r.id !== item.id)),
    add: {
      label: t("customize.fields.add"),
      action: () =>
        new AddFieldModal(app, {
          existingKeys: rows.map((r) => r.key),
          reserved: opts.reserved,
          kinds: opts.kinds,
          labelDesc: opts.add.labelDesc,
          catalog: opts.add.catalog,
          // A key added meanwhile (another tap) isn't added twice.
          onAdd: (row) => void save((cur) => (cur.some((r) => r.key === row.key) ? cur : [...cur, row])),
        }).open(),
    },
    reset: template
      ? {
          label: opts.reset.label,
          action: () =>
            void confirmDelete(app, opts.reset.confirm).then(async (ok) => {
              if (!ok) return;
              ctx.markSelfWrite(template.path);
              const done = await tryFileOp(
                () => writeTemplateFields(app, template, [], opts.specKey, opts.reserved),
                t("customize.fields.resetFailed")
              );
              if (done === null) return;
              pending.delete(template.path);
              ctx.rerender();
              void awaitCacheUpdate(app, template).then(() => ctx.rerender());
            }),
        }
      : undefined,
  });
}

// ---------------------------------------------------------------------------
// Add-field dialog
// ---------------------------------------------------------------------------

interface AddFieldOptions {
  existingKeys: string[];
  reserved: ReadonlySet<string>;
  kinds: readonly FieldKind[];
  labelDesc: string;
  catalog?: FieldSpecEditorOptions["add"]["catalog"];
  onAdd: (row: FieldRow) => void;
}

class AddFieldModal extends FormModal {
  private label = "";
  private kind: FieldKind = "text";
  /** Catalog value of a ready-made field picked from the menu ("" = none). */
  private picked = "";
  private keyLine: HTMLElement | null = null;

  constructor(
    app: App,
    private opts: AddFieldOptions
  ) {
    super(app);
    this.cta = t("common.add");
  }

  protected renderForm(contentEl: HTMLElement): void {
    contentEl.createEl("h3", { text: t("customize.addField.title") });
    new Setting(contentEl)
      .setName(t("customize.addField.label"))
      .setDesc(this.opts.labelDesc)
      .addText((c) =>
        c.setPlaceholder(t("customize.addField.labelPlaceholder")).onChange((v) => {
          this.label = v;
          this.refreshKeyLine();
        })
      );
    this.keyLine = contentEl.createDiv({ cls: "setting-item-description" });
    this.refreshKeyLine();
    new Setting(contentEl).setName(t("customize.addField.kind")).addDropdown((d) => {
      for (const k of this.opts.kinds) d.addOption(k, FIELD_KIND_LABELS[k]);
      d.setValue(this.kind).onChange((v) => (this.kind = v as FieldKind));
    });

    const options = this.opts.catalog?.(new Set(this.opts.existingKeys)) ?? [];
    if (options.length > 0) {
      new Setting(contentEl)
        .setName(t("customize.addField.builtin.name"))
        .setDesc(t("customize.addField.builtin.desc"))
        .addDropdown((d) => {
          d.addOption("", "—");
          for (const o of options) d.addOption(o.value, o.label);
          d.setValue("").onChange((v) => (this.picked = v));
        });
    }
  }

  private refreshKeyLine(): void {
    if (!this.keyLine) return;
    const key = keyFromLabel(this.label);
    // A non-blank label that derives no key starts with a digit or symbol —
    // say so live rather than on submit.
    this.keyLine.setText(
      key
        ? t("customize.addField.storedAs", { key })
        : this.label.trim()
          ? t("customize.fields.startWithLetter")
          : ""
    );
  }

  protected submit(): boolean {
    if (this.picked) {
      const hit = this.opts.catalog?.(new Set(this.opts.existingKeys)).find((o) => o.value === this.picked);
      if (hit) {
        this.opts.onAdd(rowsFromFields([hit.field])[0]);
        return true;
      }
    }
    const key = keyFromLabel(this.label);
    const check = isValidNewKey(key, this.opts.existingKeys, this.label, this.opts.reserved);
    if (!check.ok) {
      new Notice(check.reason);
      return false;
    }
    this.opts.onAdd({ id: key, key, label: this.label.trim(), kind: this.kind });
    return true;
  }
}
