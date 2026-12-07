import { Menu } from "@usememos/ui";
import { MoreHorizontalIcon, Trash2Icon } from "lucide-react";
import { cn } from "@/lib/utils";
import { useTranslate } from "@/utils/i18n";
import { SIDEBAR_ROW_SLOT_BUTTON_CLASSES } from "./SidebarRow";

/** The row's ⋯ menu: visible beside the count on touch screens, and swapped in place on desktop hover/focus. */
const TAG_MENU_TRIGGER_CLASSES = cn(
  SIDEBAR_ROW_SLOT_BUTTON_CLASSES,
  "text-mu-text-secondary transition-opacity",
  "md:pointer-events-none md:absolute md:end-1 md:opacity-0 md:group-hover/tag:pointer-events-auto md:group-hover/tag:opacity-100 md:focus-visible:pointer-events-auto md:focus-visible:opacity-100 md:data-popup-open:pointer-events-auto md:data-popup-open:opacity-100",
);

export const TAG_ROW_COUNT_HIDDEN_ON_ACTION_CLASSES =
  "transition-opacity md:group-hover/tag:opacity-0 md:group-has-[[data-popup-open]]/tag:opacity-0 md:group-has-[[data-tag-menu]:focus-visible]/tag:opacity-0";

interface Props {
  tag: string;
  onDelete: (tag: string) => void;
  disabled?: boolean;
}

const TagRowActionMenu = ({ tag, onDelete, disabled }: Props) => {
  const t = useTranslate();

  return (
    <Menu.Root modal={false}>
      <Menu.Trigger
        nativeButton={false}
        render={
          <span
            role="button"
            tabIndex={0}
            data-tag-menu=""
            aria-label={t("tag.delete.row-actions", { tag })}
            className={TAG_MENU_TRIGGER_CLASSES}
          />
        }
      >
        <MoreHorizontalIcon className="mu-icon-sm" />
      </Menu.Trigger>
      <Menu.Popup align="end">
        <Menu.Item onClick={() => onDelete(tag)} icon={<Trash2Icon />} danger disabled={disabled}>
          {t("tag.delete.action")}
        </Menu.Item>
      </Menu.Popup>
    </Menu.Root>
  );
};

export default TagRowActionMenu;
