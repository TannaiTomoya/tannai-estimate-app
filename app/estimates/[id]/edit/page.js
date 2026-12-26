import { forEstimate } from "@/lib/repair-cases";
import Link from "next/link";
import { InquiryReference } from "@/components/RepairInbox";
import { getInquiryForEstimate } from "@/lib/repair-inquiries";
import { notFound, redirect } from "next/navigation";
import EstimateForm from "@/components/EstimateForm";
import { createClient } from "@/utils/supabase/server";
import { isAuthSkipEnabled } from "@/lib/auth-skip";
import { getCompany } from "@/lib/company";
import styles from "@/components/estimate-form.module.css";

export const metadata = {
  title: "見積もり編集 | 見積もりアプリ",
};

export default async function EditEstimatePage({ params }) {
  if (isAuthSkipEnabled()) {
    return (
      <main className={styles.page}>
        <p className={styles.banner}>開発用スキップ中のため編集できません。</p>
        <Link href="/estimates">一覧へ</Link>
      </main>
    );
  }

  const { id } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: estimate } = await supabase
    .from("estimates")
    .select("*")
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (!estimate) notFound();
  const receipt = await forEstimate(supabase, user.id, estimate.id).catch(() => undefined);
  const inquiry = await getInquiryForEstimate(supabase, user.id, estimate).catch(() => undefined);

  const { data: materials, error: materialsError } = await supabase
    .from("estimate_materials")
    .select("*")
    .eq("estimate_id", id)
    .order("sort_order", { ascending: true });

  // 材料明細は保存のたびに入れ替わる。読込失敗時は空の見積として保存させない。
  if (materialsError || !Array.isArray(materials)) {
    return (
      <main className={styles.page}>
        <Link href={`/estimates/${id}`}>← 詳細へ</Link>
        <p role="alert" className={styles.banner}>材料明細を読み込めません。明細を保護するため編集を止めました。再読み込みしてください。</p>
      </main>
    );
  }

  return (
    <main>
      <div className={styles.page}>
        <div className={styles.topNav}>
          <Link href={`/estimates/${id}`}>← 詳細へ</Link>
          <h1>見積もり編集</h1>
          <span />
        </div>
        {receipt && <Link className={styles.buttonSecondary} href={`/estimates/repairs/${receipt.id}`}>電話・来店受付　{receipt.case_no} へ</Link>}
        {receipt === undefined && <p className={styles.banner}>電話・来店受付との関連を確認できません。保存前に再表示してください。</p>}
        {inquiry === undefined
          ? <p className={styles.banner}>修理相談との関連を確認できませんでした。</p>
          : <InquiryReference item={inquiry} />}
      </div>
      <EstimateForm
        managedCase={receipt !== null}
        initialEstimate={{ ...estimate, materials }}
        validDays={getCompany().validDays}
        defaultStaff={getCompany().defaultStaff}
      />
    </main>
  );
}
