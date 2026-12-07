import { Button, Menu, Tooltip } from "@usememos/ui";
import { ListTreeIcon, MoreHorizontalIcon } from "lucide-react";
import { forwardRef, useMemo, useState } from "react";
import { useMemoFilterContext } from "@/contexts/MemoFilterContext";
import { useLocalStorage, useOverflowTitle } from "@/hooks";
import { useReachability } from "@/hooks/useReachability";
import { cn } from "@/lib/utils";
import { useTranslate } from "@/utils/i18n";
import TagTree, { tagRowAriaLabel } from "../TagTree";
import DeleteTagDialog, { type TagDeleteScope } from "./DeleteTagDialog";
import {
  SIDEBAR_ROW_BOX_CLASSES,
  SIDEBAR_ROW_CLASSES,
  SIDEBAR_ROW_COUNT_RAIL_CLASSES,
  SIDEBAR_ROW_LABEL_CLASSES,
  SidebarTagMarkSlot,
  sidebarRowStateAttributes,
  sidebarRowStateClasses,
} from "./SidebarRow";
import SidebarSection from "./SidebarSection";
import TagRowActionMenu, { TAG_ROW_COUNT_HIDDEN_ON_ACTION_CLASSES } from "./TagRowActionMenu";

interface Props {
  tagCount: Record<string, number>;
  onSelect?: () => void;
  /** Whose tags these are; keeps tree expansion state from bleeding between users and views. */
  scope: string;
  /** When set, each tag row offers an action menu to permanently delete its memos in this scope. */
  deleteScope?: TagDeleteScope;
}

const TagPath = forwardRef<HTMLSpanElement, { tag: string }>(({ tag }, ref) => {
  const segments = tag.split("/");

  return (
    <span ref={ref} className="min-w-0 flex-1 truncate text-start">
      {segments.map((segment, index) => (
        <span key={`${segment}-${index}`}>
          {index > 0 && <span className="px-0.5 text-mu-text-secondary/40">/</span>}
          <span className={index === segments.length - 1 ? "text-current" : "text-mu-text-secondary/75"}>{segment}</span>
        </span>
      ))}
    </span>
  );
});
TagPath.displayName = "TagPath";

interface FlatTagRowProps {
  tag: string;
  amount: number;
  active: boolean;
  /** Computed by the parent, which already holds the translator — rows stay subscription-free. */
  ariaLabel: string;
  onClick: () => void;
  onDelete?: (tag: string) => void;
  deleteDisabled?: boolean;
}

const FlatTagRow = ({ tag, amount, active, ariaLabel, onClick, onDelete, deleteDisabled }: FlatTagRowProps) => {
  const { ref, title } = useOverflowTitle<HTMLSpanElement>(`#${tag}`);
  const state = active ? "checked" : "idle";

  if (!onDelete) {
    return (
      <button
        type="button"
        aria-label={ariaLabel}
        aria-pressed={active || undefined}
        title={title}
        {...sidebarRowStateAttributes(state)}
        className={cn(SIDEBAR_ROW_CLASSES, sidebarRowStateClasses(state))}
        onClick={onClick}
      >
        {/* Same leading slot as the tree, so the # marks hold their line when switching modes. */}
        <SidebarTagMarkSlot />
        <TagPath ref={ref} tag={tag} />
        <span className={SIDEBAR_ROW_COUNT_RAIL_CLASSES}>{amount}</span>
      </button>
    );
  }

  return (
    <div
      {...sidebarRowStateAttributes(state)}
      className={cn(SIDEBAR_ROW_BOX_CLASSES, "relative group/tag pe-1 md:pe-2", sidebarRowStateClasses(state))}
    >
      <button
        type="button"
        aria-label={ariaLabel}
        aria-pressed={active || undefined}
        title={title}
        className={SIDEBAR_ROW_LABEL_CLASSES}
        onClick={onClick}
      >
        {/* Same leading slot as the tree, so the # marks hold their line when switching modes. */}
        <SidebarTagMarkSlot />
        <TagPath ref={ref} tag={tag} />
        <span className={cn(SIDEBAR_ROW_COUNT_RAIL_CLASSES, TAG_ROW_COUNT_HIDDEN_ON_ACTION_CLASSES)}>{amount}</span>
      </button>
      <TagRowActionMenu tag={tag} onDelete={onDelete} disabled={deleteDisabled} />
    </div>
  );
};

const TagsSection = ({ tagCount, onSelect, scope, deleteScope }: Props) => {
  const t = useTranslate();
  const unreachable = useReachability() === "unreachable";
  const { getFiltersByFactor, addFilter, removeFilter } = useMemoFilterContext();
  const [treeMode, setTreeMode] = useLocalStorage<boolean>("tag-view-as-tree", false);
  const [deleteTarget, setDeleteTarget] = useState<{ tag: string; hasExactTag: boolean; subtagCount: number } | undefined>(undefined);
  const activeTags = new Set(getFiltersByFactor("tagSearch").map((filter) => filter.value));
  const activeTag = activeTags.values().next().value as string | undefined;
  const tags = useMemo(() => Object.entries(tagCount).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])), [tagCount]);

  const handleTagDeleted = (deletedTag: string, includedSubtags: boolean) => {
    const prefix = `${deletedTag}/`;
    removeFilter(
      (filter) => filter.factor === "tagSearch" && (filter.value === deletedTag || (includedSubtags && filter.value.startsWith(prefix))),
    );
  };

  if (tags.length === 0 && !deleteTarget) {
    return null;
  }

  const handleTagClick = (tag: string) => {
    const active = activeTags.has(tag);
    if (active) {
      removeFilter((filter) => filter.factor === "tagSearch" && filter.value === tag);
    } else {
      removeFilter((filter) => filter.factor === "tagSearch");
      addFilter({ factor: "tagSearch", value: tag });
    }
    onSelect?.();
  };

  const handleDeleteTag = deleteScope
    ? (tag: string) => {
        const prefix = `${tag}/`;
        setDeleteTarget({
          tag,
          hasExactTag: Object.hasOwn(tagCount, tag),
          subtagCount: Object.keys(tagCount).filter((name) => name.startsWith(prefix)).length,
        });
      }
    : undefined;

  return (
    <SidebarSection
      label={t("common.tags")}
      action={
        <Menu.Root modal={false}>
          <Tooltip.Root>
            <Tooltip.Trigger
              render={
                <Menu.Trigger
                  aria-label={`${t("common.tags")}: ${t("common.more")}`}
                  render={<Button variant="ghost" size="xs" icon={<MoreHorizontalIcon />} />}
                />
              }
            />
            <Tooltip.Popup side="top">{t("common.more")}</Tooltip.Popup>
          </Tooltip.Root>
          <Menu.Popup align="end">
            <Menu.Group>
              <Menu.GroupLabel>{t("common.tags")}</Menu.GroupLabel>
              <Menu.CheckboxItem checked={treeMode} onCheckedChange={setTreeMode} closeOnClick icon={<ListTreeIcon />}>
                {t("common.tree-mode")}
              </Menu.CheckboxItem>
            </Menu.Group>
          </Menu.Popup>
        </Menu.Root>
      }
    >
      {treeMode ? (
        <TagTree
          key={scope}
          tagAmounts={tags}
          activeTag={activeTag}
          scope={scope}
          onTagClick={handleTagClick}
          onDeleteTag={handleDeleteTag}
          deleteDisabled={unreachable}
        />
      ) : (
        <>
          {tags.map(([tag, amount]) => (
            <FlatTagRow
              key={tag}
              tag={tag}
              amount={amount}
              active={activeTags.has(tag)}
              ariaLabel={tagRowAriaLabel(t, tag, amount)}
              onClick={() => handleTagClick(tag)}
              onDelete={handleDeleteTag}
              deleteDisabled={unreachable}
            />
          ))}
        </>
      )}

      {deleteScope && (
        <DeleteTagDialog
          tag={deleteTarget?.tag}
          hasExactTag={deleteTarget?.hasExactTag ?? false}
          subtagCount={deleteTarget?.subtagCount ?? 0}
          scope={deleteScope}
          onOpenChange={(open) => {
            if (!open) setDeleteTarget(undefined);
          }}
          onDeleted={handleTagDeleted}
        />
      )}
    </SidebarSection>
  );
};

export default TagsSection;
