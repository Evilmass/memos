import { create } from "@bufbuild/protobuf";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import PagedMemoList from "@/components/PagedMemoList";
import { useMemoSelection } from "@/components/PagedMemoList/MemoSelectionContext";
import { type Memo, MemoSchema } from "@/types/proto/api/memo_service_pb";
import { User_Role } from "@/types/proto/api/user_service_pb";

const state = vi.hoisted(() => ({
  memos: [] as Memo[],
  currentUser: { name: "users/alice", username: "alice", role: 2 } as { name: string; username: string; role: number } | undefined,
  reachability: "reachable" as "reachable" | "unreachable",
  batchDeleteMemos: vi.fn(),
  toastAdd: vi.fn(),
  showErrorToast: vi.fn(),
}));

vi.mock("@/hooks/useMemoQueries", () => ({
  useInfiniteMemos: () => ({
    data: { pages: [{ memos: state.memos, nextPageToken: "" }] },
    fetchNextPage: vi.fn(async () => undefined),
    hasNextPage: false,
    isFetchingNextPage: false,
    isLoading: false,
    error: null,
    isError: false,
    isFetchNextPageError: false,
    isPaused: false,
    refetch: vi.fn(),
    isFetching: false,
  }),
  useInfiniteSemanticSearch: () => ({ data: undefined, isLoading: false, error: null, isError: false, refetch: vi.fn() }),
  useBatchDeleteMemos: () => ({ mutateAsync: state.batchDeleteMemos }),
}));

vi.mock("react-router-dom", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-router-dom")>()),
  useNavigate: () => vi.fn(),
}));

vi.mock("@/contexts/InstanceContext", () => ({
  useInstance: () => ({ profile: {} }),
}));

vi.mock("@/contexts/MemoFilterContext", () => ({
  getAboutSearchQuery: () => undefined,
  isSearchFilter: () => false,
  useMemoFilterContext: () => ({
    filters: [],
    memoView: undefined,
    removeFilter: vi.fn(),
    setFilters: vi.fn(),
    setMemoView: vi.fn(),
  }),
}));

vi.mock("@/contexts/AppSidebarContext", () => ({
  useAppSidebar: () => ({ setQuickFindOpen: vi.fn() }),
}));

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ isUserSettingsInitialized: true }),
}));

vi.mock("@/contexts/ViewContext", () => ({
  useView: () => ({ maxColumns: 1 }),
}));

vi.mock("@/hooks/useDevicePreferences", () => ({
  useDevicePreferences: () => ({ compactMode: false, fullWidth: false, includeComments: false }),
}));

vi.mock("@/hooks/useCurrentUser", () => ({
  default: () => state.currentUser,
}));

vi.mock("@/hooks/useReachability", () => ({
  useReachability: () => state.reachability,
}));

vi.mock("@/hooks/useOutbox", () => ({
  useOutboxItems: () => [],
}));

vi.mock("@/contexts/NewMemoContext", () => ({
  useNewMemo: () => ({ newMemoName: undefined }),
}));

vi.mock("@/contexts/MentionResolutionContext", () => ({
  MentionResolutionProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock("@/components/MemoFilters", () => ({
  default: () => null,
}));

vi.mock("@/lib/toast", () => ({
  toast: { add: state.toastAdd },
  showErrorToast: state.showErrorToast,
}));

vi.mock("@/i18n", () => ({ default: { language: "en" } }));

vi.mock("@/utils/i18n", () => ({
  useTranslate: () => (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key),
  translate: (key: string) => key,
}));

const SelectableCard = ({ memo }: { memo: Memo }) => {
  const { isSelectionMode, isSelected, toggleSelect } = useMemoSelection();
  return (
    <div
      data-testid={memo.name}
      data-selection-mode={String(isSelectionMode)}
      data-selected={String(isSelected(memo.name))}
      onClick={(event) => isSelectionMode && toggleSelect(memo.name, { shiftKey: event.shiftKey })}
    >
      {memo.content}
    </div>
  );
};

const memoOf = (name: string, creator = "users/alice") => create(MemoSchema, { name, creator, content: `Content ${name}` });

const renderBatchList = (enableBatchActions = true) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PagedMemoList enableBatchActions={enableBatchActions} renderer={(memo) => <SelectableCard key={memo.name} memo={memo} />} />
    </QueryClientProvider>,
  );

describe("PagedMemoList batch deletion", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.currentUser = { name: "users/alice", username: "alice", role: User_Role.USER };
    state.reachability = "reachable";
    state.memos = [memoOf("memos/1"), memoOf("memos/2"), memoOf("memos/3"), memoOf("memos/other", "users/bob")];
    state.batchDeleteMemos.mockResolvedValue({ deleted: ["memos/1", "memos/2"], failed: [] });
  });

  it("hides the batch select toggle when no loaded memos are manageable", () => {
    state.memos = [memoOf("memos/other", "users/bob")];
    renderBatchList(true);
    expect(screen.queryByRole("button", { name: "memo.batch.select" })).not.toBeInTheDocument();
  });

  it("supports range selection, select all, confirmation, and exits on full success", async () => {
    renderBatchList(true);

    fireEvent.click(screen.getByRole("button", { name: "memo.batch.select" }));
    expect(screen.getByRole("region", { name: "memo.batch.toolbar" })).toBeInTheDocument();
    expect(screen.getByText('memo.batch.selected-count:{"count":0,"total":3}')).toBeInTheDocument();

    // Select memos/1 then Shift+click memos/3 to select all 3 manageable memos.
    fireEvent.click(screen.getByTestId("memos/1"));
    fireEvent.click(screen.getByTestId("memos/3"), { shiftKey: true });
    expect(screen.getByTestId("memos/1")).toHaveAttribute("data-selected", "true");
    expect(screen.getByTestId("memos/2")).toHaveAttribute("data-selected", "true");
    expect(screen.getByTestId("memos/3")).toHaveAttribute("data-selected", "true");
    expect(screen.getByText('memo.batch.selected-count:{"count":3,"total":3}')).toBeInTheDocument();

    // Deselect memos/3 so only 2 are selected, then delete.
    fireEvent.click(screen.getByTestId("memos/3"));
    expect(screen.getByText('memo.batch.selected-count:{"count":2,"total":3}')).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "common.delete" }));
    expect(await screen.findByText('memo.batch.delete-confirm:{"count":2}')).toBeInTheDocument();

    const deleteButtons = screen.getAllByRole("button", { name: "common.delete" });
    fireEvent.click(deleteButtons[deleteButtons.length - 1]);

    await waitFor(() => {
      expect(state.batchDeleteMemos).toHaveBeenCalledWith([
        { name: "memos/1", parent: undefined },
        { name: "memos/2", parent: undefined },
      ]);
    });
    expect(state.toastAdd).toHaveBeenCalledWith({
      title: 'memo.batch.delete-success:{"count":2}',
      type: "success",
    });
    await waitFor(() => {
      expect(screen.queryByRole("region", { name: "memo.batch.toolbar" })).not.toBeInTheDocument();
    });
  });

  it("keeps only failed memos selected after a partial failure", async () => {
    state.batchDeleteMemos.mockResolvedValueOnce({
      deleted: ["memos/1"],
      failed: [{ name: "memos/2", error: new Error("boom") }],
    });

    renderBatchList(true);
    fireEvent.click(screen.getByRole("button", { name: "memo.batch.select" }));
    fireEvent.click(screen.getByTestId("memos/1"));
    fireEvent.click(screen.getByTestId("memos/2"));

    fireEvent.click(screen.getByRole("button", { name: "common.delete" }));
    const deleteButtons = await screen.findAllByRole("button", { name: "common.delete" });
    fireEvent.click(deleteButtons[deleteButtons.length - 1]);

    await waitFor(() => {
      expect(state.showErrorToast).toHaveBeenCalledWith('memo.batch.delete-partial-error:{"deleted":1,"failed":1}');
    });
    expect(screen.getByRole("region", { name: "memo.batch.toolbar" })).toBeInTheDocument();
    expect(screen.getByTestId("memos/1")).toHaveAttribute("data-selected", "false");
    expect(screen.getByTestId("memos/2")).toHaveAttribute("data-selected", "true");
  });

  it("exits selection mode on Escape and disables batch select while offline", () => {
    state.reachability = "unreachable";
    const { rerender } = renderBatchList(true);
    expect(screen.getByRole("button", { name: "memo.batch.select" })).toBeDisabled();

    state.reachability = "reachable";
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <PagedMemoList enableBatchActions renderer={(memo) => <SelectableCard key={memo.name} memo={memo} />} />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "memo.batch.select" }));
    expect(screen.getByRole("region", { name: "memo.batch.toolbar" })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("region", { name: "memo.batch.toolbar" })).not.toBeInTheDocument();
  });
});
