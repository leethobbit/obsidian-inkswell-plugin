/**
 * The generic editor for one overridable list (Customize → Scene statuses,
 * Writing prompts, Revision checklists, Publishing checklist, To-do markers).
 * Renders the EFFECTIVE list — shipped + the writer's override — as a
 * reorderable list editor: rename inline (shipped items only when the spec
 * allows it), hide/show and remove from the row menu, add customs, reset.
 * Grouped lists render one list per group with group rename/hide and custom
 * groups.
 *
 * Persistence: every edit → override op → normalize against the list's spec →
 * `settings.listOverrides[id]` → saveSettings → ctx.rerender(). Consumers read
 * the resolvers at their next render (AGENTS.md gotcha 17). An edit is applied
 * to the override STORED when it's saved, never to the one this render drew
 * from: a rename saved a moment before (then "Add", a row menu, a confirm
 * dialog from the old render) must survive.
 */

import { Menu, Notice } from "obsidian";
import { MessageKey, t } from "../i18n";
import {
  AddedItem,
  EffectiveGroup,
  EffectiveItem,
  ListGroup,
  ListOverride,
  ListSpec,
  applyGroupedOverride,
  applyOverride,
  newListItemId,
  normalizeListOverride,
} from "../lib/list-override";
import { renderListEditor } from "../lib/list-editor";
import { promptText } from "../scenes/scene-actions";
import { taggedInput } from "../views/panel-kit";
import { LIST_META, OverridableListId } from "../settings/overridable-lists";
import * as ops from "./override-ops";
import type { SectionCtx } from "./section";

/** The item nouns an override editor can name (each maps to whole-phrase keys). */
export type OverrideNoun = "task" | "checkpoint" | "field" | "status" | "marker" | "prompt";

/** Per-noun copy: one key per phrase, never a noun spliced into a sentence. */
const NOUN_KEYS: Record<OverrideNoun, { empty: MessageKey; add: MessageKey; title: MessageKey; aria: MessageKey }> = {
  task: { empty: "list.task.empty", add: "list.task.add", title: "list.task.new", aria: "list.task.aria" },
  checkpoint: {
    empty: "list.checkpoint.empty",
    add: "list.checkpoint.add",
    title: "list.checkpoint.new",
    aria: "list.checkpoint.aria",
  },
  field: { empty: "list.field.empty", add: "list.field.add", title: "list.field.new", aria: "list.field.aria" },
  status: { empty: "list.status.empty", add: "list.status.add", title: "list.status.new", aria: "list.status.aria" },
  marker: { empty: "list.marker.empty", add: "list.marker.add", title: "list.marker.new", aria: "list.marker.aria" },
  prompt: { empty: "list.prompt.empty", add: "list.prompt.add", title: "list.prompt.new", aria: "list.prompt.aria" },
};

export interface OverrideEditorOptions<X> {
  listId: OverridableListId;
  spec: ListSpec<X>;
  /** Flat shipped items (grouped lists: each carries `group`). */
  shipped: readonly AddedItem<X>[];
  /** Shipped groups, for grouped lists. */
  shippedGroups?: readonly { id: string; label: string }[];
  /** Whether the writer can add custom items (statuses: no). */
  allowAdd: boolean;
  /** Whether the writer can add custom groups (grouped lists only). */
  allowAddGroup?: boolean;
  /** Extra controls per row (a custom prompt's phase/category, a task's optional flag). */
  renderExtra?(body: HTMLElement, item: EffectiveItem<X>, patch: (p: Partial<AddedItem<X>>) => void): void;
  /** Build a new custom item (the label is asked for here; return extras). Null cancels. */
  newItemExtra?(): Promise<X | null> | X | null;
  /** Noun for buttons/prompts, e.g. "checkpoint", "prompt", "task" (picks the copy keys). */
  noun: OverrideNoun;
  intro?: string;
  /** Ask before removing a custom item (default: remove at once). */
  confirmRemove?(item: EffectiveItem<X>): Promise<boolean>;
  /** The Notice shown after a custom item is removed (default: checklist wording). */
  removeNotice?(item: EffectiveItem<X>): string;
  /** After every save — e.g. push a changed list to live editors (never refreshView). */
  onSaved?: () => void;
}

/** One edit, applied to the override stored at save time. */
type OverrideEdit<X> = (current: ListOverride<X> | undefined) => ListOverride<X>;

/** Read the current stored override for a list (typed loosely — the spec re-narrows on write). */
function current<X>(ctx: SectionCtx, id: OverridableListId): ListOverride<X> | undefined {
  return (ctx.plugin.settings.listOverrides as Record<string, ListOverride<X> | undefined>)[id];
}

async function persist<X>(
  ctx: SectionCtx,
  id: OverridableListId,
  next: ListOverride<X> | undefined,
  spec: ListSpec<X>,
  onSaved?: () => void
): Promise<void> {
  const normalized = next ? normalizeListOverride(next, spec) : undefined;
  const all = ctx.plugin.settings.listOverrides as Record<string, unknown>;
  if (normalized) all[id] = normalized;
  else delete all[id];
  ctx.plugin.settings.listOverrides = all;
  await ctx.plugin.saveSettings();
  onSaved?.();
  ctx.rerender();
}

export function renderOverrideEditor<X extends object>(
  host: HTMLElement,
  ctx: SectionCtx,
  opts: OverrideEditorOptions<X>
): void {
  const { listId, spec } = opts;
  const meta = LIST_META[listId];
  const o = current<X>(ctx, listId);
  const save = (edit: OverrideEdit<X>) =>
    void persist(ctx, listId, edit(current<X>(ctx, listId)), spec, opts.onSaved);

  if (opts.intro) host.createEl("p", { cls: "inkswell-stats__muted", text: opts.intro });

  const grouped = !!opts.shippedGroups;
  if (grouped) {
    const groups = applyGroupedOverride(
      (opts.shippedGroups ?? []).map((g) => ({
        id: g.id,
        label: g.label,
        items: opts.shipped.filter((s) => s.group === g.id),
      })),
      o
    );
    for (const g of groups) renderGroup(host, ctx, opts, g, groups, save);
    if (opts.allowAddGroup) {
      const foot = host.createDiv({ cls: "inkswell-listedit__foot" });
      const add = foot.createEl("button", { text: t("list.addGroup") });
      add.type = "button";
      add.onclick = async () => {
        const label = await promptText(ctx.app, {
          title: t("list.newGroup"),
          value: "",
          multiline: false,
          cta: t("common.add"),
        });
        if (!label?.trim()) return;
        const group = { id: newListItemId(meta.groupPrefix ?? "pg"), label: label.trim() };
        save((cur) => ops.addGroup(cur, group));
      };
      renderReset(foot, ctx, listId, spec, o);
    } else {
      renderReset(host.createDiv({ cls: "inkswell-listedit__foot" }), ctx, listId, spec, o);
    }
    return;
  }

  const items = applyOverride(opts.shipped, o);
  renderItems(host, ctx, opts, o, items, save, (ids) => save((cur) => ops.setOrder(cur, ids)));
}

function renderGroup<X extends object>(
  host: HTMLElement,
  ctx: SectionCtx,
  opts: OverrideEditorOptions<X>,
  g: EffectiveGroup<X>,
  all: EffectiveGroup<X>[],
  save: (edit: OverrideEdit<X>) => void
): void {
  const shipped = opts.shippedGroups?.find((s) => s.id === g.id);
  const card = host.createEl("details", { cls: "inkswell-customize__card" });
  card.open = ctx.cards.isOpen(`${opts.listId}:${g.id}`);
  card.addEventListener("toggle", () => ctx.cards.setOpen(`${opts.listId}:${g.id}`, card.open));
  const summary = card.createEl("summary", { cls: "inkswell-customize__groupsum" });
  summary.createSpan({ text: g.label });
  if (g.hidden) summary.createSpan({ cls: "inkswell-customize__badge", text: t("customize.badge.hidden") });
  if (g.custom) summary.createSpan({ cls: "inkswell-customize__badge", text: t("customize.badge.yours") });
  const body = card.createDiv({ cls: "inkswell-customize__cardbody" });

  // Group header controls: rename + hide/show (+ remove for custom groups).
  const head = body.createDiv({ cls: "inkswell-customize__grouphead" });
  const name = taggedInput(head, `customize:${opts.listId}:group:${g.id}`, { type: "text" });
  name.value = g.label;
  name.setAttribute("aria-label", t("list.groupName"));
  name.onchange = () => save((cur) => ops.setGroupLabel(cur, g.id, name.value, shipped?.label));
  const hide = head.createEl("button", { text: g.hidden ? t("list.showGroup") : t("list.hideGroup") });
  hide.type = "button";
  hide.onclick = () => save((cur) => ops.setGroupHidden(cur, g.id, !g.hidden));
  if (g.custom) {
    const rm = head.createEl("button", { text: t("list.removeGroup") });
    rm.type = "button";
    rm.onclick = () => {
      if (g.items.some((i) => !i.custom)) return; // can't happen — shipped items never sit in custom groups
      save((cur) => ops.removeGroup(cur, g.id));
    };
  }

  // Reorder within a group = a new GLOBAL order: this group's new item order
  // spliced into the other groups' current orders.
  const reorder = (ids: readonly string[]) => {
    const global = all.flatMap((x) => (x.id === g.id ? [...ids] : x.items.map((i) => i.id)));
    save((cur) => ops.setOrder(cur, global));
  };
  renderItems(body, ctx, opts, undefined, g.items, save, reorder, g.id);
}

function renderItems<X extends object>(
  host: HTMLElement,
  ctx: SectionCtx,
  opts: OverrideEditorOptions<X>,
  /** The override this render drew from: only decides whether Reset shows. */
  o: ListOverride<X> | undefined,
  items: EffectiveItem<X>[],
  save: (edit: OverrideEdit<X>) => void,
  reorder: (ids: readonly string[]) => void,
  groupId?: string
): void {
  const { listId, spec } = opts;
  const meta = LIST_META[listId];
  const nounKeys = NOUN_KEYS[opts.noun];
  const prefix = `customize:${listId}${groupId ? `:${groupId}` : ""}`;

  renderListEditor<EffectiveItem<X>>(host, {
    items,
    keyPrefix: prefix,
    dragType: `inkswell/customize-${listId}`,
    reorderable: spec.allowOrder,
    emptyText: t(nounKeys.empty),
    rowClass: (it) => `${it.hidden ? "is-hidden" : ""} ${it.custom ? "is-custom" : ""}`.trim() || undefined,
    locked: (it) => !it.custom,
    renderRow(el, it) {
      // A list that forbids renaming shipped items shows their SHIPPED name as
      // text (a stray stored label is ignored here, as in the resolver).
      const fixed = spec.allowRename === false && !it.custom;
      if (fixed) {
        el.createSpan({ cls: "inkswell-customize__fixedlabel", text: it.shippedLabel ?? it.label });
      } else {
        const label = taggedInput(el, `${prefix}:label:${it.id}`, { type: "text" });
        label.value = it.label;
        label.setAttribute("aria-label", t(nounKeys.aria));
        label.onchange = () => save((cur) => ops.setItemLabel(cur, it.id, label.value, it.shippedLabel));
      }
      if (!fixed && it.shippedLabel && it.shippedLabel !== it.label) {
        el.createSpan({
          cls: "inkswell-stats__muted inkswell-customize__was",
          text: t("list.wasLabel", { label: it.shippedLabel }),
        });
      }
      if (it.custom) el.createSpan({ cls: "inkswell-customize__badge", text: t("customize.badge.yours") });
      if (it.hidden) el.createSpan({ cls: "inkswell-customize__badge", text: t("customize.badge.hidden") });
      opts.renderExtra?.(el, it, (p) => save((cur) => ops.patchItem(cur, it.id, p)));
    },
    extendMenu(menu: Menu, it) {
      menu.addItem((i) =>
        i
          .setTitle(it.hidden ? t("list.show") : t("list.hide"))
          .setIcon(it.hidden ? "eye" : "eye-off")
          .onClick(() => save((cur) => ops.setItemHidden(cur, it.id, !it.hidden)))
      );
      if (spec.allowRename !== false && it.shippedLabel && it.shippedLabel !== it.label) {
        menu.addItem((i) =>
          i
            .setTitle(t("list.restoreName"))
            .setIcon("rotate-ccw")
            .onClick(() => save((cur) => ops.setItemLabel(cur, it.id, it.shippedLabel ?? "", it.shippedLabel)))
        );
      }
    },
    onReorder: (next) => reorder(next.map((i) => i.id)),
    onRemove: (it) => {
      if (!it.custom) return;
      void (async () => {
        if (opts.confirmRemove && !(await opts.confirmRemove(it))) return;
        save((cur) => ops.removeItem(cur, it.id));
        new Notice(
          opts.removeNotice?.(it) ?? t("list.removed", { label: it.label })
        );
      })();
    },
    add: opts.allowAdd
      ? {
          label: t(nounKeys.add),
          action: async () => {
            const label = await promptText(ctx.app, {
              title: t(nounKeys.title),
              value: "",
              multiline: false,
              cta: t("common.add"),
            });
            if (!label?.trim()) return;
            const extra = opts.newItemExtra ? await opts.newItemExtra() : ({} as X);
            if (extra === null) return;
            const item = {
              id: newListItemId(meta.idPrefix),
              label: label.trim(),
              ...(groupId ? { group: groupId } : {}),
              ...extra,
            } as AddedItem<X>;
            save((cur) => ops.addItem(cur, item));
          },
        }
      : undefined,
    reset: !groupId ? resetOption(ctx, listId, spec, o, opts.onSaved) : undefined,
  });
}

function resetOption<X>(
  ctx: SectionCtx,
  listId: OverridableListId,
  spec: ListSpec<X>,
  o: ListOverride<X> | undefined,
  onSaved?: () => void
): { label: string; action(): void } | undefined {
  if (!o) return undefined;
  return {
    label: t("list.resetDefaults"),
    action: () => void persist(ctx, listId, undefined, spec, onSaved),
  };
}

function renderReset<X>(
  foot: HTMLElement,
  ctx: SectionCtx,
  listId: OverridableListId,
  spec: ListSpec<X>,
  o: ListOverride<X> | undefined
): void {
  const reset = resetOption(ctx, listId, spec, o);
  if (!reset) return;
  const btn = foot.createEl("button", { cls: "inkswell-listedit__reset", text: reset.label });
  btn.type = "button";
  btn.onclick = () => reset.action();
}

/** Re-exported for sections that need to build a ListGroup. */
export type { ListGroup };
