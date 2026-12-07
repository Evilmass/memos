import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { attachmentKeys } from "@/hooks/useAttachmentQueries";
import { listMemosForFilter, memoKeys, useBatchDeleteMemos } from "@/hooks/useMemoQueries";
import { userKeys } from "@/hooks/useUserQueries";
import { buildTagFilter } from "@/lib/cel-filter";
import { State } from "@/types/proto/api/common_pb";
import { type Memo, MemoSchema } from "@/types/proto/api/memo_service_pb";

const mocks = vi.hoisted(() => ({
  listMemos: vi.fn(),
  deleteMemo: vi.fn(),
  forgetUnavailableMemo: vi.fn(async () => undefined),
}));

vi.mock("@/connect", () => ({
  memoServiceClient: {
    listMemos: mocks.listMemos,
    deleteMemo: mocks.deleteMemo,
  },
}));

vi.mock("@/lib/offline/reading-copy", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/offline/reading-copy")>();
  return {
    ...actual,
    forgetUnavailableMemo: mocks.forgetUnavailableMemo,
  };
});

const memoOf = (name: string, fields: Partial<Memo> = {}) =>
  create(MemoSchema, { name, creator: "users/alice", content: `body ${name}`, ...fields } as Record<string, unknown>);

describe("buildTagFilter", () => {
  it("matches only the exact tag by default", () => {
    expect(buildTagFilter("work")).toBe('tag in ["work"]');
    expect(buildTagFilter("work", false)).toBe('tag in ["work"]');
  });

  it("includes nested subtags when includeSubtags is enabled", () => {
    expect(buildTagFilter("work", true)).toBe('tag in ["work"] || tags.exists(t, t.startsWith("work/"))');
    expect(buildTagFilter('a"b', true)).toBe('tag in ["a\\"b"] || tags.exists(t, t.startsWith("a\\"b/"))');
  });
});

describe("listMemosForFilter", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("paginates through all pages, deduplicates names, and applies canDelete", async () => {
    mocks.listMemos
      .mockResolvedValueOnce({
        memos: [memoOf("memos/1", { creator: "users/alice" }), memoOf("memos/2", { creator: "users/bob" })],
        nextPageToken: "page-2",
      })
      .mockResolvedValueOnce({
        memos: [memoOf("memos/1", { creator: "users/alice" }), memoOf("memos/3", { creator: "users/alice" })],
        nextPageToken: "",
      });

    const memos = await listMemosForFilter({
      state: State.ARCHIVED,
      filter: 'tag in ["work"]',
      canDelete: (memo) => memo.creator === "users/alice",
    });

    expect(memos.map((memo) => memo.name)).toEqual(["memos/1", "memos/3"]);
    expect(mocks.listMemos).toHaveBeenCalledTimes(2);
    expect(mocks.listMemos.mock.calls[0][0]).toMatchObject({
      state: State.ARCHIVED,
      filter: 'tag in ["work"]',
      pageSize: 1000,
      pageToken: "",
    });
    expect(mocks.listMemos.mock.calls[1][0]).toMatchObject({
      pageToken: "page-2",
    });
  });
});

describe("useBatchDeleteMemos", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const renderBatchHook = () => {
    const queryClient = new QueryClient();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
    const hook = renderHook(() => useBatchDeleteMemos(), { wrapper });
    return { queryClient, invalidateSpy, ...hook };
  };

  it("deletes unique targets, treats NotFound as deleted, and invalidates caches once", async () => {
    mocks.deleteMemo.mockImplementation(async ({ name }: { name: string }) => {
      if (name === "memos/comment-1") {
        throw new ConnectError("memo not found", Code.NotFound);
      }
      return {};
    });

    const { result, queryClient, invalidateSpy } = renderBatchHook();
    queryClient.setQueryData(memoKeys.detail("memos/1"), memoOf("memos/1"));

    let outcome: Awaited<ReturnType<typeof result.current.mutateAsync>> | undefined;
    await act(async () => {
      outcome = await result.current.mutateAsync([
        { name: "memos/1" },
        { name: "memos/1" },
        { name: "memos/comment-1", parent: "memos/parent-kept" },
      ]);
    });

    expect(outcome).toEqual({
      deleted: ["memos/1", "memos/comment-1"],
      failed: [],
    });
    expect(mocks.deleteMemo).toHaveBeenCalledTimes(2);
    expect(queryClient.getQueryData(memoKeys.detail("memos/1"))).toBeNull();
    expect(mocks.forgetUnavailableMemo).toHaveBeenCalledWith(queryClient, "memos/1");
    expect(mocks.forgetUnavailableMemo).toHaveBeenCalledWith(queryClient, "memos/comment-1");
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: memoKeys.comments("memos/parent-kept") });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: memoKeys.detail("memos/parent-kept") });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: memoKeys.lists() });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: userKeys.stats() });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: attachmentKeys.lists() });
  });

  it("reports partial failures while still cleaning up deleted memos", async () => {
    const denied = new ConnectError("permission denied", Code.PermissionDenied);
    mocks.deleteMemo.mockImplementation(async ({ name }: { name: string }) => {
      if (name === "memos/2") {
        throw denied;
      }
      return {};
    });

    const { result, queryClient, invalidateSpy } = renderBatchHook();

    let outcome: Awaited<ReturnType<typeof result.current.mutateAsync>> | undefined;
    await act(async () => {
      outcome = await result.current.mutateAsync([{ name: "memos/1" }, { name: "memos/2" }]);
    });

    expect(outcome?.deleted).toEqual(["memos/1"]);
    expect(outcome?.failed).toEqual([{ name: "memos/2", error: denied }]);
    expect(mocks.forgetUnavailableMemo).toHaveBeenCalledWith(queryClient, "memos/1");
    expect(mocks.forgetUnavailableMemo).not.toHaveBeenCalledWith(queryClient, "memos/2");
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: memoKeys.lists() });
  });
});
