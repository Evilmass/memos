import { AlertDialog, Button, Checkbox, Field, Spinner } from "@usememos/ui";
import { useEffect, useState } from "react";
import useCurrentUser from "@/hooks/useCurrentUser";
import { listMemosForFilter, useBatchDeleteMemos } from "@/hooks/useMemoQueries";
import { useReachability } from "@/hooks/useReachability";
import { buildTagFilter, combineCELFilters } from "@/lib/cel-filter";
import { handleError } from "@/lib/error";
import { showErrorToast, toast } from "@/lib/toast";
import type { State } from "@/types/proto/api/common_pb";
import type { Memo } from "@/types/proto/api/memo_service_pb";
import { useTranslate } from "@/utils/i18n";
import { canManageMemo } from "@/utils/user";

export interface TagDeleteScope {
  state: State;
  baseFilter?: string;
}

interface Props {
  tag: string | undefined;
  hasExactTag: boolean;
  subtagCount: number;
  scope: TagDeleteScope;
  onOpenChange: (open: boolean) => void;
  onDeleted: (tag: string, includedSubtags: boolean) => void;
}

const isAbortError = (error: unknown) =>
  typeof error === "object" && error !== null && "name" in error && (error as { name?: unknown }).name === "AbortError";

const DeleteTagDialog = ({ tag, hasExactTag, subtagCount, scope, onOpenChange, onDeleted }: Props) => {
  const t = useTranslate();
  const currentUser = useCurrentUser();
  const unreachable = useReachability() === "unreachable";
  const { mutateAsync: batchDeleteMemos } = useBatchDeleteMemos();

  const [includeSubtags, setIncludeSubtags] = useState(true);
  const [matchingMemos, setMatchingMemos] = useState<Memo[] | undefined>(undefined);
  const [loadError, setLoadError] = useState<unknown>(undefined);
  const [reloadToken, setReloadToken] = useState(0);
  const [isDeleting, setIsDeleting] = useState(false);

  const open = Boolean(tag);
  const canToggleSubtags = hasExactTag && subtagCount > 0;
  const effectiveIncludeSubtags = hasExactTag ? (subtagCount > 0 ? includeSubtags : false) : true;

  useEffect(() => {
    if (tag) {
      setIncludeSubtags(true);
    }
  }, [tag]);

  useEffect(() => {
    if (!tag) {
      setMatchingMemos(undefined);
      setLoadError(undefined);
      return;
    }

    const controller = new AbortController();
    setMatchingMemos(undefined);
    setLoadError(undefined);

    const filter = combineCELFilters(scope.baseFilter, buildTagFilter(tag, effectiveIncludeSubtags));
    void listMemosForFilter({
      state: scope.state,
      filter,
      canDelete: (memo) => canManageMemo(memo, currentUser),
      signal: controller.signal,
    })
      .then((memos) => {
        if (!controller.signal.aborted) {
          setMatchingMemos(memos);
        }
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted && !isAbortError(error)) {
          setLoadError(error);
        }
      });

    return () => controller.abort();
  }, [tag, effectiveIncludeSubtags, scope.state, scope.baseFilter, currentUser, reloadToken]);

  const handleConfirm = async () => {
    if (!tag || !matchingMemos || matchingMemos.length === 0) return;

    try {
      setIsDeleting(true);
      const result = await batchDeleteMemos(
        matchingMemos.map((memo) => ({
          name: memo.name,
          parent: memo.parent,
        })),
      );

      if (result.failed.length === 0) {
        toast.add({
          title: t("tag.delete.success", { tag, count: result.deleted.length }),
          type: "success",
        });
        onDeleted(tag, effectiveIncludeSubtags);
        onOpenChange(false);
        return;
      }

      if (result.deleted.length > 0) {
        showErrorToast(
          t("memo.batch.delete-partial-error", {
            deleted: result.deleted.length,
            failed: result.failed.length,
          }),
        );
        setReloadToken((count) => count + 1);
      } else {
        handleError(result.failed[0].error, showErrorToast, {
          context: "Delete tag memos",
          fallbackMessage: t("common.error-occurred"),
        });
      }
    } finally {
      setIsDeleting(false);
    }
  };

  const isLoadingCount = open && matchingMemos === undefined && !loadError;
  const memoCount = matchingMemos?.length ?? 0;

  const renderDescription = () => {
    if (isLoadingCount) {
      return (
        <span className="inline-flex items-center gap-2">
          <Spinner size="sm" />
          <span>{t("tag.delete.counting")}</span>
        </span>
      );
    }
    if (loadError) {
      return t("tag.delete.load-error");
    }
    if (memoCount === 0) {
      return t("tag.delete.no-deletable-memos");
    }
    if (effectiveIncludeSubtags && subtagCount > 0) {
      return t("tag.delete.confirm-description-with-subtags", { count: memoCount, tag: tag ?? "" });
    }
    return t("tag.delete.confirm-description", { count: memoCount, tag: tag ?? "" });
  };

  return (
    <AlertDialog.Root open={open} onOpenChange={(nextOpen) => !isDeleting && onOpenChange(nextOpen)}>
      <AlertDialog.Popup>
        <AlertDialog.Title>{t("tag.delete.confirm-title", { tag: tag ?? "" })}</AlertDialog.Title>
        <AlertDialog.Description>{renderDescription()}</AlertDialog.Description>

        {canToggleSubtags && (
          <Field.Root>
            <Field.Label>
              <Checkbox size="sm" checked={includeSubtags} disabled={isDeleting} onCheckedChange={setIncludeSubtags} />
              <span>{t("tag.delete.include-subtags", { count: subtagCount })}</span>
            </Field.Label>
          </Field.Root>
        )}

        {Boolean(loadError) && (
          <div>
            <Button variant="neutral" size="sm" disabled={isDeleting} onClick={() => setReloadToken((count) => count + 1)}>
              {t("common.retry")}
            </Button>
          </div>
        )}

        <AlertDialog.Footer>
          <Button variant="ghost" disabled={isDeleting} onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button
            variant="danger"
            disabled={isDeleting || unreachable || isLoadingCount || Boolean(loadError) || memoCount === 0}
            loading={isDeleting}
            loadingLabel={t("common.delete")}
            onClick={handleConfirm}
          >
            {t("common.delete")}
          </Button>
        </AlertDialog.Footer>
      </AlertDialog.Popup>
    </AlertDialog.Root>
  );
};

export default DeleteTagDialog;
