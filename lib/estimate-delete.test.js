import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { deleteOwnedEstimate } from "./estimate-delete.js";

function createMockSupabase({ count = 0, error = null, onDelete } = {}) {
  const state = { filters: {} };
  const builder = {
    eq(column, value) {
      state.filters[column] = value;
      return builder;
    },
    then(resolve) {
      if (onDelete) onDelete(state.filters);
      resolve({ data: null, error, count });
    },
  };
  return {
    from() {
      return {
        delete() {
          return builder;
        },
      };
    },
  };
}

describe("deleteOwnedEstimate", () => {
  it("未ログインは削除できない", async () => {
    const supabase = createMockSupabase({ count: 1 });
    const result = await deleteOwnedEstimate(supabase, {
      id: "est-1",
      userId: "",
    });
    assert.equal(result.ok, false);
    assert.equal(result.code, "unauthenticated");
  });

  it("他人の見積もりは削除できない（0件・データは残る）", async () => {
    let calledWith = null;
    const supabase = createMockSupabase({
      count: 0,
      onDelete: (filters) => {
        calledWith = filters;
      },
    });
    const result = await deleteOwnedEstimate(supabase, {
      id: "est-other",
      userId: "user-a",
    });
    assert.equal(result.ok, false);
    assert.equal(result.code, "not_found");
    assert.equal(calledWith.id, "est-other");
    assert.equal(calledWith.user_id, "user-a");
  });

  it("所有者は見積もりを削除できる", async () => {
    let calledWith = null;
    const supabase = createMockSupabase({
      count: 1,
      onDelete: (filters) => {
        calledWith = filters;
      },
    });
    const result = await deleteOwnedEstimate(supabase, {
      id: "est-1",
      userId: "user-a",
    });
    assert.equal(result.ok, true);
    assert.equal(calledWith.id, "est-1");
    assert.equal(calledWith.user_id, "user-a");
  });
});
