import { Button, Checkbox, Field } from "@usememos/ui";
import { Trash2Icon } from "lucide-react";
import { useEffect, useState } from "react";
import ConfirmDialog from "@/components/ConfirmDialog";
import { type BatchDeleteMemosResult, useBatchDeleteMemos } from "@/hooks/useMemoQueries";
import { useReachability } from "@/hooks/useReachability";
import { handleError } from "@/lib/error";
import { showErrorToast, toast } from "@/lib/toast";
import type { Memo } from "@/types/proto/api/memo_service_pb";
import { useTranslate } from "@/utils/i18n";

interface Props {
  selectedMemos: Memo[];
  totalSelectableCount: number;
  allSelected: boolean;
  someSelected: boolean;
  onToggleSelectAll: () => void;
  onCancel: () => void;
  onDeleted: (result: BatchDeleteMemosResult) => void;
}

const BatchActionBar = ({
  selectedMemos,
  totalSelectableCount,
  allSelected,
  someSelected,
  onToggleSelectAll,
  onCancel,
  onDeleted,
}: Props) => {
  const t = useTranslate();
  const unreachable = useReachability() === "unreachable";
  const { mutateAsync: batchDeleteMemos } = useBatchDeleteMemos();
  const [confirmOpen, setConfirmOpen] = useState(false);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !confirmOpen) {
        onCancel();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [confirmOpen, onCancel]);

  const handleConfirmDelete = async () => {
    if (selectedMemos.length === 0) return;

    const result = await batchDeleteMemos(
      selectedMemos.map((memo) => ({
        name: memo.name,
        parent: memo.parent,
      })),
    );

    if (result.failed.length === 0) {
      toast.add({
        title: t("memo.batch.delete-success", { count: result.deleted.length }),
        type: "success",
      });
    } else if (result.deleted.length > 0) {
      showErrorToast(
        t("memo.batch.delete-partial-error", {
          deleted: result.deleted.length,
          failed: result.failed.length,
        }),
      );
    } else {
      handleError(result.failed[0].error, showErrorToast, {
        context: "Batch delete memos",
        fallbackMessage: t("common.error-occurred"),
      });
    }

    onDeleted(result);
  };

  const selectedCount = selectedMemos.length;

  return (
    <>
      <div
        role="region"
        aria-label={t("memo.batch.toolbar")}
        className="sticky bottom-4 z-20 mx-auto mt-4 flex w-full max-w-xl flex-wrap items-center justify-between gap-2 rounded-mu-lg border border-mu-edge bg-mu-surface px-3 py-2 shadow-md"
      >
        <div className="flex flex-wrap items-center gap-3">
          <Field.Root>
            <Field.Label>
              <Checkbox size="sm" checked={allSelected} indeterminate={someSelected && !allSelected} onCheckedChange={onToggleSelectAll} />
              <span>{allSelected ? t("memo.batch.deselect-all") : t("memo.batch.select-all")}</span>
            </Field.Label>
          </Field.Root>
          <span className="mu-caption tabular-nums text-mu-text-secondary">
            {t("memo.batch.selected-count", { count: selectedCount, total: totalSelectableCount })}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <Button variant="ghost" size="sm" onClick={onCancel}>
            {t("common.cancel")}
          </Button>
          <Button
            variant="danger"
            size="sm"
            disabled={selectedCount === 0 || unreachable}
            icon={<Trash2Icon />}
            onClick={() => setConfirmOpen(true)}
          >
            {t("common.delete")}
          </Button>
        </div>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={t("memo.batch.delete-confirm", { count: selectedCount })}
        description={t("memo.delete-confirm-description")}
        confirmLabel={t("common.delete")}
        cancelLabel={t("common.cancel")}
        confirmVariant="danger"
        onConfirm={handleConfirmDelete}
      />
    </>
  );
};

export default BatchActionBar;
