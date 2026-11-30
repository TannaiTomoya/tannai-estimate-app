"use client";

import { useState, useTransition } from "react";
import { deleteEstimateAction } from "@/app/actions";

export default function DeleteEstimateButton({
  estimateId,
  title,
  className,
}) {
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();

  function handleClick() {
    const label = title ? `「${title}」` : "この見積もり";
    const ok = window.confirm(
      `${label}を削除しますか？\n材料・実績も一緒に消えます。この操作は取り消せません。`,
    );
    if (!ok) return;

    setError("");
    startTransition(async () => {
      const result = await deleteEstimateAction(estimateId);
      if (result?.error) {
        setError(result.error);
      }
    });
  }

  return (
    <span>
      <button
        type="button"
        className={className}
        onClick={handleClick}
        disabled={pending}
      >
        {pending ? "削除中…" : "削除"}
      </button>
      {error ? (
        <span role="alert" style={{ display: "block", color: "#ff8a8a", fontSize: "0.85rem", marginTop: "0.35rem" }}>
          {error}
        </span>
      ) : null}
    </span>
  );
}
