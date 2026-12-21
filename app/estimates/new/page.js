import Link from "next/link";
import { DeliveryHistory } from "@/components/EstimateDelivery";
import { deliveryHistory } from "@/lib/estimate-mail";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/utils/supabase/server";
import { getOwnedInquiry, initialFromInquiry } from "@/lib/repair-inquiries";
import { InquiryReference } from "@/components/RepairInbox";
import EstimateForm from "@/components/EstimateForm";
import { isAuthSkipEnabled } from "@/lib/auth-skip";
import { getCompany } from "@/lib/company";
import styles from "@/components/estimate-form.module.css";

export const metadata = {
  title: "新規見積もり | 見積もりアプリ",
};

export default async function NewEstimatePage({ searchParams }) {
  const skip = isAuthSkipEnabled();
  const company = getCompany();
  const { inquiry, draft } = await searchParams;
  const draftId = !skip && inquiry === undefined && draft !== undefined ? draft : null;
  if (draftId !== null && (typeof draftId !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(draftId))) notFound();
  let item = null;
  let history;
  if (inquiry !== undefined) {
    if (skip) notFound();
    const db = await createClient();
    const { data: { user } } = await db.auth.getUser();
    if (!user) redirect("/login");
    item = await getOwnedInquiry(db, user.id, inquiry);
    if (!item) notFound();
    if (item.estimate) redirect(`/estimates/${item.estimate.id}`);
    history = await deliveryHistory(db, user.id, item.request_key).catch(() => null);
  }

  return (
    <main>
      <div className={styles.page}>
        <div className={`${styles.topNav} ${styles.newEstimateNav}`}>
          {item ? <Link href="/estimates#inquiries">← 一覧へ</Link> : (
            // eslint-disable-next-line @next/next/no-html-link-for-pages -- Trigger beforeunload for unsaved changes.
            <a href="/estimates">← 一覧へ</a>
          )}
          <h1>{item ? "修理相談から見積書を作成" : "新規見積もり作成"}</h1>
          <a
            className={styles.headExample}
            href={skip ? "/estimate/head.html" : "/office"}
            target="_blank"
            rel="noopener noreferrer"
            title="入力中の見積もりを残して、別タブで開きます"
          >
            {skip ? "改良ヘッドの作例を試す" : "改良ヘッド・CAD（社内）"} <span aria-hidden="true">↗</span>
          </a>
        </div>
        <InquiryReference item={item} />
        {item && <DeliveryHistory history={history} />}
      </div>
      <EstimateForm
        key={item?.request_key ?? draftId ?? "new"}
        draftId={draftId?.toLowerCase()}
        initialEstimate={item ? initialFromInquiry(item) : null}
        inquiryKey={item?.request_key ?? null}
        authSkipped={skip}
        validDays={company.validDays}
        defaultStaff={company.defaultStaff}
      />
    </main>
  );
}
