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
  const { inquiry } = await searchParams;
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
          <Link href={item ? "/estimates#inquiries" : "/estimates"}>← 一覧へ</Link>
          <h1>{item ? "修理相談から見積書を作成" : "新規見積もり作成"}</h1>
          <a
            className={styles.headExample}
            href="/estimate/head.html"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="改良ヘッドの作例を試す（別タブで開きます）"
            title="入力中の見積もりを残して、別タブで作例を開きます"
          >
            改良ヘッドの作例を試す <span aria-hidden="true">↗</span>
          </a>
        </div>
        <InquiryReference item={item} />
        {item && <DeliveryHistory history={history} />}
      </div>
      <EstimateForm
        key={item?.request_key ?? "new"}
        initialEstimate={item ? initialFromInquiry(item) : null}
        inquiryKey={item?.request_key ?? null}
        authSkipped={skip}
        validDays={company.validDays}
        defaultStaff={company.defaultStaff}
      />
    </main>
  );
}
