import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import EstimateForm from "@/components/EstimateForm";
import { getCompany } from "@/lib/company";
import { loadCase } from "../../server";
import s from "../../desk.module.css";

export default async function RepairQuote({params}) {
  const {c}=await loadCase((await params).id);
  if (c.estimate_id) redirect("/estimates/"+c.estimate_id);
  if (c.state!=="open" || c.issued_at) notFound();
  const company=getCompany();
  return <main>
    <div className={s.shell}>
      <Link className={s.back} href={"/estimates/repairs/"+c.id}>← {c.case_no} の受付へ</Link>
      <h1>修理の見積もり</h1>
      <p>社内確認用　{c.machine}　／　{c.symptom}</p>
      <p>連絡先や症状は見積書の備考に転記しません。金額と宛名を確認して保存してください。</p>
    </div>
    <EstimateForm key={c.id} caseId={c.id}
      initialEstimate={{customer_name:c.customer,title:c.machine+" 修理",pricing_mode:"short",status:"draft"}}
      validDays={company.validDays} defaultStaff={company.defaultStaff}/>
  </main>;
}
