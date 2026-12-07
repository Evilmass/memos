import { create } from "@bufbuild/protobuf";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import TagsSection from "@/components/AppSidebar/TagsSection";
import { MemoFilterProvider, useMemoFilterContext } from "@/contexts/MemoFilterContext";
import { State } from "@/types/proto/api/common_pb";
import { type Memo, MemoSchema } from "@/types/proto/api/memo_service_pb";
import { User_Role } from "@/types/proto/api/user_service_pb";

const mocks = vi.hoisted(() => ({
  listMemosForFilter: vi.fn(),
  batchDeleteMemos: vi.fn(),
  toastAdd: vi.fn(),
  showErrorToast: vi.fn(),
  reachability: "reachable" as "reachable" | "unreachable",
  currentUser: { name: "users/alice", username: "alice", role: 2 },
}));

vi.mock("@/hooks/useMemoQueries", () => ({
  listMemosForFilter: mocks.listMemosForFilter,
  useBatchDeleteMemos: () => ({ mutateAsync: mocks.batchDeleteMemos }),
}));

vi.mock("@/hooks/useCurrentUser", () => ({
  default: () => mocks.currentUser,
}));

vi.mock("@/hooks/useReachability", () => ({
  useReachability: () => mocks.reachability,
}));

vi.mock("@/lib/toast", () => ({
  toast: { add: mocks.toastAdd },
  showErrorToast: mocks.showErrorToast,
}));

vi.mock("@/utils/i18n", () => ({
  useTranslate: () => (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key),
}));

const ActiveTagsProbe = () => {
  const { getFiltersByFactor } = useMemoFilterContext();
  return (
    <output data-testid="active-tags">
      {getFiltersByFactor("tagSearch")
        .map((f) => f.value)
        .join(",")}
    </output>
  );
};

const memoOf = (name: string) => create(MemoSchema, { name, creator: "users/alice", content: `Memo ${name}` });

const renderTagsSection = (
  tagCount: Record<string, number>,
  options: { deleteScope?: { state: State; baseFilter?: string }; initialEntry?: string } = {},
) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[options.initialEntry ?? "/"]}>
        <MemoFilterProvider>
          <TagsSection tagCount={tagCount} scope="home" deleteScope={options.deleteScope} />
          <ActiveTagsProbe />
        </MemoFilterProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );

describe("Delete entire tag", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mocks.reachability = "reachable";
    mocks.currentUser = { name: "users/alice", username: "alice", role: User_Role.USER };
    mocks.batchDeleteMemos.mockResolvedValue({ deleted: ["memos/1", "memos/2"], failed: [] });
  });

  it("includes subtags by default, allows toggling to exact-only, and clears matching active tag filters", async () => {
    mocks.listMemosForFilter.mockImplementation(async ({ filter }: { filter?: string }) => {
      if (filter?.includes("startsWith")) {
        return [memoOf("memos/1"), memoOf("memos/2")];
      }
      return [memoOf("memos/1")];
    });

    renderTagsSection(
      { work: 1, "work/frontend": 1 },
      {
        deleteScope: { state: State.NORMAL, baseFilter: 'creator == "users/alice"' },
        initialEntry: "/?filter=tagSearch:work%2Ffrontend",
      },
    );

    expect(screen.getByTestId("active-tags")).toHaveTextContent("work/frontend");

    fireEvent.click(screen.getByRole("button", { name: 'tag.delete.row-actions:{"tag":"work"}' }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "tag.delete.action" }));

    expect(await screen.findByText('tag.delete.confirm-title:{"tag":"work"}')).toBeInTheDocument();
    expect(await screen.findByText('tag.delete.confirm-description-with-subtags:{"count":2,"tag":"work"}')).toBeInTheDocument();

    const includeSubtagsCheckbox = screen.getByRole("checkbox");
    expect(includeSubtagsCheckbox).toHaveAttribute("aria-checked", "true");

    // Unchecking subtags re-queries with exact tag filter only.
    fireEvent.click(includeSubtagsCheckbox);
    expect(await screen.findByText('tag.delete.confirm-description:{"count":1,"tag":"work"}')).toBeInTheDocument();
    expect(mocks.listMemosForFilter).toHaveBeenLastCalledWith(
      expect.objectContaining({
        state: State.NORMAL,
        filter: '(creator == "users/alice") && (tag in ["work"])',
      }),
    );

    // Re-check subtags and confirm deletion.
    fireEvent.click(includeSubtagsCheckbox);
    expect(await screen.findByText('tag.delete.confirm-description-with-subtags:{"count":2,"tag":"work"}')).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "common.delete" }));

    await waitFor(() => {
      expect(mocks.batchDeleteMemos).toHaveBeenCalledWith([
        { name: "memos/1", parent: undefined },
        { name: "memos/2", parent: undefined },
      ]);
    });
    expect(mocks.toastAdd).toHaveBeenCalledWith({
      title: 'tag.delete.success:{"tag":"work","count":2}',
      type: "success",
    });
    // The active subtag filter `#work/frontend` is cleared because `#work` + subtags were deleted.
    await waitFor(() => {
      expect(screen.getByTestId("active-tags")).toHaveTextContent("");
    });
  });

  it("allows deleting a structural parent tag in tree mode without an exact-tag checkbox", async () => {
    localStorage.setItem("tag-view-as-tree", "true");
    mocks.listMemosForFilter.mockResolvedValue([memoOf("memos/10")]);
    mocks.batchDeleteMemos.mockResolvedValue({ deleted: ["memos/10"], failed: [] });

    renderTagsSection({ "personal/travel": 1 }, { deleteScope: { state: State.NORMAL } });

    fireEvent.click(screen.getByRole("button", { name: 'tag.delete.row-actions:{"tag":"personal"}' }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "tag.delete.action" }));

    expect(await screen.findByText('tag.delete.confirm-description-with-subtags:{"count":1,"tag":"personal"}')).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(mocks.listMemosForFilter).toHaveBeenCalledWith(
      expect.objectContaining({
        filter: '(tag in ["personal"] || tags.exists(t, t.startsWith("personal/")))',
      }),
    );
  });

  it("disables deletion when no manageable memos match the tag", async () => {
    mocks.listMemosForFilter.mockResolvedValue([] as Memo[]);

    renderTagsSection({ shared: 2 }, { deleteScope: { state: State.NORMAL } });

    fireEvent.click(screen.getByRole("button", { name: 'tag.delete.row-actions:{"tag":"shared"}' }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "tag.delete.action" }));

    expect(await screen.findByText("tag.delete.no-deletable-memos")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "common.delete" })).toBeDisabled();
  });
});
