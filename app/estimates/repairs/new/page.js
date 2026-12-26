import Link from "next/link";
import { randomUUID } from "node:crypto";
import { requireOperator } from "../server";
import { Reception } from "../Forms";
import s from "../desk.module.css";

export default async function NewRepair() {
  await requireOperator();
  return <main className={s.shell}>
    <Link className={s.back} href="/estimates/repairs">← 修理受付へ</Link>
    <h1>電話・来店の受付</h1>
    <p>同じ相談の続きは、元の受付から記録します。受付内容は保存後に変更できません。</p>
    <Reception token={randomUUID()}/>
  </main>;
}
