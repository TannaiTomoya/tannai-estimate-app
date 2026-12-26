(() => { "use strict";
const TAX_RATE = 0.1;
function calcPersonDays(workerCount, plannedDays) {
  const workers = Number(workerCount) || 0;
  const days = Number(plannedDays) || 0;
  return Math.round(workers * days * 10) / 10;
}

function calcLaborCost(workerCount, plannedDays, unitPrice) {
  const personDays = calcPersonDays(workerCount, plannedDays);
  const price = Number(unitPrice) || 0;
  // 人工は0.1刻み。整数化してから掛け、50銭を確実に切り上げる。
  return Math.round(Math.round(personDays * 10) * price / 10);
}

function calcMaterialPurchaseTotal(materials) {
  return (materials || []).reduce((sum, row) => {
    const price = Number(row.unitPurchasePrice) || 0;
    const qty = Number(row.quantity) || 0;
    return sum + Math.round(price * qty);
  }, 0);
}

function calcMaterialCost(purchaseTotal, markupRate) {
  const rate = Number(markupRate) || 0;
  // 掛け率は0.01刻み。1.38倍などの浮動小数点誤差を避ける。
  return Math.round((Number(purchaseTotal) || 0) * Math.round(rate * 100) / 100);
}

function calcSubtotal({
  laborCost,
  materialCost,
  consumablesCost,
  techFee,
  miscCost,
}) {
  return (
    (Number(laborCost) || 0) +
    (Number(materialCost) || 0) +
    (Number(consumablesCost) || 0) +
    (Number(techFee) || 0) +
    (Number(miscCost) || 0)
  );
}

/** 消費税は小数点以下を切り捨てる（例: 19,847.3 → 19,847） */
function calcTax(subtotal, taxRate = TAX_RATE) {
  const value = (Number(subtotal) || 0) * taxRate;
  // 浮動小数点の誤差でちょうどの整数が1円下になるのを防ぐ
  return Math.floor(value + 1e-9);
}

function calcTotalWithTax(subtotal, taxAmount) {
  return (Number(subtotal) || 0) + (Number(taxAmount) || 0);
}

function calcEffectiveUnitPrice(subtotal, personDays) {
  if (!personDays) return null;
  return Math.round((Number(subtotal) || 0) / personDays);
}

function computeEstimateTotals(input){
  if(input.pricingMode!=='standard')throw new Error('試算版は通常見積もり専用です。');
  const personDays=calcPersonDays(input.workerCount,input.plannedDays);
  const laborCost=calcLaborCost(input.workerCount,input.plannedDays,input.unitPrice);
  const materialPurchaseTotal=calcMaterialPurchaseTotal(input.materials);
  const materialCost=calcMaterialCost(materialPurchaseTotal,input.markupRate);
  const subtotal=calcSubtotal({...input,laborCost,materialCost});
  const taxAmount=calcTax(subtotal);
  return {personDays,laborCost,materialPurchaseTotal,materialCost,subtotal,taxAmount,
    totalWithTax:calcTotalWithTax(subtotal,taxAmount),taxRate:TAX_RATE,riskAlerts:[]};
}

globalThis.TannaiTotals = computeEstimateTotals; })();
/* 改良ヘッドの材料概算。寸法は mm、質量は kg、金額は円。 */
(() => {
  'use strict';

  const fields = {
    diameter: ['ヘッド径', 1200, 2000, 10],
    length: ['呼び長さ', 1700, 2400, 5],
    wingThickness: ['攪拌・共回り羽根の板厚', 24, 50, 1],
    cutterThickness: ['掘削羽根の板厚', 30, 60, 1],
    quantity: ['数量', 1, 20, 1],
    price: ['鋼材単価', 1, 10000, 1],
    markup: ['掛け率', 1, 3, 0.01],
    workers: ['作業人数', 1, 10, 1],
    days: ['作業日数', 0.1, 30, 0.1],
    labor: ['1人1日単価', 0, 1000000, 1],
    misc: ['諸経費', 0, 10000000, 1],
  };
  function validate(input) {
    for (const [key, [label, min, max, step]] of Object.entries(fields)) {
      const value = input?.[key];
      // Compare with the nearest permitted decimal (1.15 * 100 is not always integral).
      const factor = 1 / step;
      const validStep = Number.isFinite(value) && (step >= 1 ? value % step === 0 : Math.round(value * factor) / factor === value);
      if (!validStep || value < min || value > max) {
        throw new Error(label + 'は' + min + '〜' + max + 'の範囲内の' +
          (step === 1 ? '整数' : '値（' + step + '刻み）') + 'を入力してください。');
      }
    }
  }

  const kgPerMm3 = 7.85e-6;
  const tube = (outer, wall, length) => Math.PI * (outer - wall) * wall * length;

  // Rows 0–6 follow the drawing unless a value is explicitly overridden.
  // Wire order: id, name, count, a, b, c, purchase rate, type (added rows only).
  // Null = calculated default. [id] = excluded standard part.
  function defaults(i) {
    const span=Number(((i.diameter-190.7)/2).toFixed(2));
    return [
      [0,'主軸',1,190.7,i.shaftThickness??20,i.length-145,i.price,'pipe'],
      [1,'攪拌羽根',2,i.wingThickness,175,span,i.price,'plate'],
      [2,'共回り羽根',4,i.wingThickness,170,(i.diameter-254)/2,i.price,'plate'],
      [3,'掘削羽根',2,i.cutterThickness,190,span,i.price,'plate'],
      [4,'共回りボス',2,254,30,200,i.price,'pipe'],
      [5,'ドーナツプレート',4,36,260,190,i.price,'ring'],
      [6,'固定板',2,19,50,180,i.price,'plate'],
    ];
  }
  function check(value,min,max,label,factor=1){
    if(!Number.isFinite(value)||value<min||value>max||Math.round(value*factor)/factor!==value)
      throw Error(label+'は'+min+'〜'+max+'の範囲で'+(factor===1?'整数':1/factor+'刻み')+'で入力してください。');
  }
  function literal(s,max){
    return typeof s==='string' && s.length<=max && s.trim()!=='' &&
      !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(s);
  }
  function assemble(i){
    const rows=defaults(i),changes=i.edits??[];
    let last=-1;
    if(!Array.isArray(changes)||changes.length>27)throw Error('追加できる部品は20行までです。');
    for(const change of changes){
      if(!Array.isArray(change))throw Error('材料明細を確認してください。');
      const id=change[0];
      if(!Number.isInteger(id)||id<=last||id>=27||id>rows.length)throw Error('明細番号が正しくありません。');
      last=id;
      if(id<7){
        if(change.length===1){rows[id]=null;continue;}
        if(change.length!==7 || (id===0&&(change[3]!==null||change[4]!==null)) ||
           (id>0&&id<4&&change[3]!==null))throw Error('連動する寸法は図面の入力欄で変更してください。');
        for(let k=1;k<=6;k++)if(change[k]!==null)rows[id][k]=change[k];
      }else{
        if(change.length!==8||!['pipe','plate','buy','kg'].includes(change[7]))throw Error('部品の種類を選択してください。');
        const row=change.slice();
        if(row[6]===null&&row[7]!=='buy')row[6]=i.price;
        rows.push(row);
      }
    }
    return rows.filter(Boolean);
  }
  function costRow(part){
    const [id,name,count,a,b,c,rate,kind]=part;
    if(!literal(name,20))throw Error('部品名は1〜20文字で入力してください。');
    check(count,1,999,'点数');
    check(rate,0,kind==='buy'?10000000:10000,kind==='buy'?'仕入単価':'kg単価');
    let kg=0,spec, yen;
    if(kind==='buy'||kind==='kg'){
      if(typeof a!=='string'||(a!==''&&!literal(a,32))||c!==null||(kind==='buy'&&b!==null))throw Error('規格は32文字以内で入力してください。');
      spec=a||'規格指定なし';
      if(kind==='kg'){check(b,0.001,10000,'1点の質量',1000);kg=b*count;}
      else yen=rate*count;
    }else{
      check(a,0.1,3000,kind==='pipe'?'外径':'板厚',10);
      check(b,0.1,5000,kind==='pipe'?'肉厚':kind==='ring'?'外径':'幅',10);
      check(c,id===0?1:0.1,10000,id===5?'内径':'長さ',id===0?10:100);
      if(kind==='plate'){
        spec=a+'t × '+b+' × '+c+'L';
        // Round only once, after multiplying exact hundredths of mm and density.
        const volume=BigInt(Math.round(a*10))*BigInt(Math.round(b*10))*BigInt(Math.round(c*100))*BigInt(count);
        const mass=volume*785n;
        kg=Number(mass)/1e12;
        yen=Number((mass*BigInt(rate)+500000000000n)/1000000000000n);
      }else if(kind==='pipe'){
        if(b*2>=a)throw Error('パイプの肉厚は外径の半分未満にしてください。');
        kg=tube(a,b,c)*count*kgPerMm3;
        spec='φ'+a+' × '+b+'t × '+c+'L';
      }else{
        if(c>=b)throw Error('内径は外径より小さくしてください。');
        kg=tube(b,(b-c)/2,a)*count*kgPerMm3;
        spec=a+'t × φ'+b+' × 内径φ'+c;
      }
    }
    if(kg>1000000)throw Error('1行の質量が100万kgを超えています。寸法と点数を確認してください。');
    return {id,name,spec,count,kg,yen:yen??Math.round(kg*rate),part};
  }
  function normalized(input){
    const edits=input.edits??[];
    const shaft=edits.find(e=>e[0]===0);
    return {...input,edits,shaftThickness:input.shaftThickness??20,
      shaftLength:shaft?.[5]??input.length-145,shaftIncluded:shaft?.length!==1};
  }
  globalThis.priceHeadEstimate = function priceHeadEstimate(input) {
    validate(input);
    const {diameter,length,wingThickness,cutterThickness,quantity,markup,workers,days,labor,misc,shaftThickness,shaftLength}=normalized(input);
    check(shaftThickness,1,90,'主軸肉厚',10);
    const wingSpan=(diameter-190.7)/2;
    const dims={diameter,length,wingThickness,cutterThickness,shaftThickness,shaftLength,wingSpan,
      counterSpan:(diameter-254)/2,cutterSpan:wingSpan};
    const rows=assemble(input).map(costRow);
    const mass = rows.reduce((sum, item) => sum + item.kg, 0);
    const purchase = rows.reduce((sum, item) => sum + item.yen, 0);
    const base = {
      pricingMode: 'standard', workload: 'medium',
      workerCount: workers, plannedDays: days, unitPrice: labor, markupRate: markup,
      materials: [{ name: '改良ヘッド用鋼材', quantity, unitPurchasePrice: purchase }],
      consumablesCost: 0, techFee: 0, miscCost: misc,
    };
    const single = globalThis.TannaiTotals(base);
    const unitLabor = single.laborCost;
    // 1台ごとに円単位で丸めた工賃を台数倍する。人工・材料費・消費税は案件全体で計算。
    const totals = quantity === 1 ? single : globalThis.TannaiTotals({
      ...base, plannedDays: days * quantity, unitPrice: unitLabor / single.personDays,
    });
    return { ...totals, riskAlerts: single.riskAlerts, rows, mass, purchase, dims, unitLabor };
  };
  const fieldNames=Object.keys(fields);
  function cadKey(i){
    return [i.diameter,i.length,i.wingThickness,i.cutterThickness,i.shaftThickness,i.shaftLength,Number(i.shaftIncluded)].join(',');
  }
  function encode(input){
    const i=normalized(input);
    const values=[...fieldNames.map(k=>i[k]),i.shaftThickness,i.shaftLength,Number(i.shaftIncluded)];
    const data=new TextEncoder().encode(JSON.stringify(i.edits));
    const suffix=btoa(String.fromCharCode(...data)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
    return '#head-v2='+values.join(',')+'~'+suffix;
  }
  function decode(hash){
    if(typeof hash!=='string'||hash.length>6500)throw Error('試算のリンクを確認してください。');
    const match=/^#head-v2=([0-9.,]+)~([A-Za-z0-9_-]+)$/.exec(hash);
    if(!match)throw Error('試算の形式が正しくありません。');
    const nums=match[1].split(',').map(Number);
    const bytes=Uint8Array.from(atob(match[2].replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
    const edits=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
    const input=Object.fromEntries(fieldNames.map((k,j)=>[k,nums[j]]));
    const i=normalized({...input,edits,shaftThickness:nums[11]});
    globalThis.priceHeadEstimate(i);
    if(encode(i)!==hash)throw Error('主軸や部品の内容が一致しません。');
    return i;
  }
  globalThis.HeadBOM={defaults,assemble,normalized,costRow,encode,decode,cadKey};
})();

// Estimate-only front elevation based on CadMac/assembly.js, in model mm.
// Reference silhouettes, projected edges, teeth and joints are schematic.
(() => {
  'use strict';
  function dimension(value,min,max,step,name){
    const valid=Number.isFinite(value)&&(step===0.1?Math.round(value*10)/10===value:
      Number.isInteger(value)&&(value-min)%step===0);
    if(!valid||value<min||value>max)
      throw new RangeError(name+'は'+min+'〜'+max+' mm（'+step+' mm刻み）で指定してください。');
    return value;
  }
  globalThis.drawHeadEstimate = function drawHeadEstimate({
    diameter=1600,length=2000,wingThickness=36,cutterThickness=45,
    shaftThickness=20,shaftLength=length-145,shaftIncluded=true
  }={}){
    dimension(diameter,1200,2000,10,'外径');
    dimension(length,1700,2400,5,'本体長');
    dimension(wingThickness,24,50,1,'攪拌・共回り羽根の板厚');
    dimension(cutterThickness,30,60,1,'掘削羽根の板厚');
    dimension(shaftThickness,1,90,0.1,'主軸の肉厚');
    dimension(shaftLength,1,10000,0.1,'主軸の素材長');
    if(typeof shaftIncluded!=='boolean')throw new TypeError('主軸の明細を確認してください。');
    const entities = [];
    function line(x1,y1,x2,y2,layer='PART'){
      if(x1!==x2||y1!==y2)entities.push({type:'line',x1,y1,x2,y2,layer});
    }
    const thin=(...xy)=>line(...xy,'DIM');
    const arc=(x,y,r,start,end)=>entities.push({type:'arc',x,y,r,start,end,layer:'PART'});
    const circle=(x,y,r)=>entities.push({type:'circle',x,y,r,layer:'PART'});
    function chain(points,layer='PART'){
      for(let i=1;i<points.length;i++)line(...points[i-1],...points[i],layer);
    }
    function rect(x,y,w,h,layer){
      chain([[x,y],[x+w,y],[x+w,y+h],[x,y+h],[x,y]],layer);
    }
    function label(x,y,text,h=44,layer='NOTE'){
      entities.push({type:'text',x,y,h,text:String(text),angle:0,layer});
    }
    const value=(x,y,text,h=40)=>label(x,y,text,h,'DIM');
    function arrow(x,y,xx,yy,len=32){
      const d=Math.hypot(xx-x,yy-y),u=(xx-x)/d,v=(yy-y)/d;
      for(const side of [-1,1])thin(x,y,x+len*(u+side*.24*v),y+len*(v-side*.24*u));
    }
    function vertical(x,lo,hi,tx,ty,text,sz=42){
      thin(x,lo,x,hi);
      for(const y of [lo,hi]){
        thin(x-22,y,x+22,y);arrow(x,y,x,y===lo?hi:lo,Math.min(31,(hi-lo)*.34));
      }
      value(tx,ty,text,sz);
    }
    function lead(x,y,tx,ty){
      thin(x,y,tx,ty);arrow(tx,ty,x,y,32);
    }


    // The nominal length starts at the collar. The coupling projects 250 mm
    // above this datum. Only the five otherwise equal axial spaces can vary.
    const radius=diameter/2, shaft=190.7/2;
    const shaftInnerDiameter=(1907-2*Math.round(shaftThickness*10))/10;
    const gap=(length-965)/5;
    const segments=[20,100,gap,100,gap,170,gap,100,gap,170,gap,160,145];
    const m=[length];
    for(const span of segments)m.push(m[m.length-1]-span);
    const mid=i=>(m[i]+m[i+1])/2;
    const top=length;
    const left=n=>-radius-n, right=n=>radius+n;
    const title='φ'+diameter+' 改良ヘッド　'+length+'L';
    label(left(395),top+167,title,57);
    label(right(420),top+167,'見積参考図・製作不可',56);

    // Keep the axial stations independent of material gauge. The narrow
    // edge lines are visual cues proportional to the printed reference.
    const wingEdge=25*wingThickness/36;
    const wingRoot=m[3]-wingEdge;
    for(const s of [-1,1]){
      chain([[s*shaft,top],[s*shaft,top+28],[s*72,top+28],[s*72,top+84],
        [s*63,top+106],[s*63,top+148]]);
      arc(s*63,top+159,11,s>0?90:270,s>0?270:450);
      chain([[s*63,top+170],[s*63,top+199],[s*54,top+228],[s*54,top+250]]);
      line(s*shaft,m[1],s*shaft,wingRoot);
      line(s*shaft,m[4]+7,s*shaft,m[5]+36);
      line(s*shaft,m[6]-36,s*shaft,m[9]+36);
      line(s*shaft,m[10]-36,s*shaft,m[12]);
    }
    line(-54,top+250,54,top+250);
    line(-shaft,top+28,shaft,top+28);
    line(-72,top+84,72,top+84);
    line(-63,top+106,63,top+106);
    line(0,top+250,0,top+28);
    rect(-118,m[1],236,20);
    label(206,top+158,'6-80M',47);
    label(0,mid(2),'φ190.7',39);
    function hatch(y){
      const a=Math.PI*.139,c=Math.cos(a),s=Math.sin(a);
      const p=(x,t)=>[x*c-t*s,y+x*s+t*c];
      chain([p(-90,-15),p(90,-15),p(90,15),p(-90,15),p(-90,-15)]);
      for(let k=0;k<6;k++){
        const x=-90+30*k;
        thin(...p(x,-15),...p(x+30,15));
        thin(...p(x,15),...p(x+30,-15));
      }
    }

    hatch(top-73);hatch(mid(7));

    // Stirring paddles.
    for(const s of [-1,1]){
      const end=radius*s;
      chain([[s*shaft,wingRoot],[end,wingRoot],[end,m[4]],[s*134,m[4]]]);
      line(s*shaft,wingRoot-26*wingThickness/36,end,wingRoot-26*wingThickness/36);
      chain([[s*shaft,wingRoot],[s*119,m[3]-.36*wingEdge],[s*142,m[3]],[end,m[3]],[end,wingRoot]]);
      chain([[s*134,m[4]],[s*114,m[4]+3],[s*shaft,m[4]+7]]);
    }

    // Two anti-rotation blades. The fixed annular plates are independent
    // of the wing thickness. Circular ends have a 15 mm sagitta.
    for(const center of [mid(5),mid(9)]){
      const lo=center-85,hi=center+85;
      for(const s of [-1,1]){
        line(s*127,hi,s*(radius-15),hi);
        line(s*127,lo,s*(radius-15),lo);
        const r=(85*85+15*15)/30,a=Math.atan2(85,r-15)*180/Math.PI;
        arc(s*(radius-r),center,r,s>0?360-a:180-a,s>0?360+a:180+a);
      }
      rect(-127,lo,254,170);
      rect(-130,lo-36,260,36);
      rect(-130,hi,260,36);
      rect(-25,center-80,50,160);
      line(0,center-82,0,center+82,'AXIS');
      for(const y of [center-60,center+60]){
        rect(-37,y-9,74,18);
        rect(-45,y-15,12,30);
        chain([[27,y-15],[39,y-15],[45,y-9],[45,y+9],[39,y+15],[27,y+15],[27,y-15]]);
        thin(37,y-14,37,y+14);
      }
    }


    // Keep five left and six right teeth. Their schematic pitches change
    // with the span, without altering their profiles or the end margins.
    for(const sign of [-1,1]){
      const end=sign*radius;
      chain([[sign*shaft,m[11]],[end,m[11]],[end,m[12]],[sign*shaft,m[12]]]);
      const inset=m[11]-13*cutterThickness/45;
      line(sign*shaft,inset,end,inset);
      line(sign*shaft,194,end,194);
      line(sign*shaft,185,end,185);
      for(let i=0;i<(sign<0?5:6);i++){
        const x=sign<0?-radius+35+i*(radius-256)/4:119+i*(radius-151)/5;
        chain([[x-23,229],[x+23,229],[x+23,100],[x+15,87],[x-13,75],[x-23,83],[x-23,229]]);
        thin(x-23,117,x+23,136);
      }
    }
    chain([[-shaft,145],[-86,119],[-60,99],[-45,99],[-22,46],[-22,0],[22,0],[22,46],[45,99],[60,99],[86,119],[shaft,145]]);
    rect(-24,82,48,102);
    line(-55,99,55,99);
    line(-22,46,22,46);
    line(-shaft,145,shaft,145);


    // The vertical chain shows every consecutive station, including the
    // central 100 mm interval marked beside the shaft in the photograph.
    const pos=right(174);
    thin(pos,0,pos,top);
    for(const y of m)thin(pos-34,y,pos+34,y);
    segments.forEach((span,i)=>value(pos+85,i===0?top+20:i===1?top-80:mid(i),span,43));
    for(const y of [m[0],m[1]])thin(130,y,pos-34,y);
    for(const y of [m[7],m[8]])thin(355,y,right(34),y);

    // Body length and shaft dimensions use their original, separate datums.
    vertical(left(300),0,top,left(396),mid(5)-51,length,45);
    vertical(left(138),m[12],top-100,left(220),mid(5)-111,length-245,43);
    thin(left(300),0,-63,0);
    thin(left(138),m[12],left(15),m[12]);
    thin(left(138),top-100,-128,top-100);
    thin(left(195),top-50,-115,top-50);
    thin(left(195),top,-130,top);
    value(left(232),top-25,50);
    vertical(206,m[5],top-51,275,mid(2),top-51-m[5],40);
    thin(130,m[5],206,m[5]);
    thin(120,top-51,206,top-51);
    vertical(-53,160,m[10]-36,22,(m[10]+124)/2,m[10]-36-160,40);
    vertical(left(46),0,m[12],left(137),71,145,40);
    thin(left(74),145,left(5),145);
    thin(left(74),195,left(5),195);
    value(left(203),189,50,38);
    thin(-radius,145,-radius,93);
    thin(-radius+50,145,-radius+50,93);
    value(-radius+25,40,50,38);

    // Horizontal true diameter, clear of the pilot and tooth callouts.
    for(const s of [-1,1]){
      thin(s*radius,s<0?8:135,s*radius,-125);
      arrow(s*radius,-106,0,-106,37);
    }
    thin(-radius,-106,radius,-106);
    value(0,-60,'φ'+diameter,49);

    // The separate 19 mm two-hole plate detail retains its own dimensions.
    const x=left(745),y=mid(5)+209;
    rect(x-25,y-90,50,180);
    for(const dy of [-60,60])circle(x,y+dy,10);
    thin(x-25,y+108,x+25,y+108);
    for(const u of [-25,25])thin(x+u,y+105,x+u,y+126);
    value(x,y+159,'50',40);
    thin(x-66,y+90,x-66,y-90);
    thin(x-77,y+90,x-43,y+90);thin(x-77,y-90,x-43,y-90);
    value(x-128,y,'180');
    thin(x+46,y-90,x+46,y+90);
    for(const v of [-90,-60,60,90])thin(x+36,y+v,x+59,y+v);
    value(x+105,y+99,'30');value(x+105,y,'120');value(x+105,y-99,'30');

    label(x,y-205,'19 t × 50 × 180L',46);
    lead(left(545),y+10,-21,mid(5)+19);
    const annularY=mid(7)-20;
    label(left(755),annularY,'ドーナツプレート',47);
    label(left(755),annularY-67,'36 t × 260φ × 190φ',46);
    lead(left(510),annularY,-78,m[5]+20);
    label(left(765),mid(9)+87,'共回りボス',47);
    label(left(765),mid(9)+20,'254φ × 30 t × 200L',46);
    lead(left(590),mid(9)+87,-93,mid(9)+29);

    // The estimator uses radial blank lengths to the shaft / boss radius.
    // All text anchors are centered. Offset them by half the label width
    // to align the names and both formats of the dimensional specification.
    const wingSpan=Number((radius-shaft).toFixed(2)), counterSpan=radius-127;
    function bladeNote(name,gauge,stock,span,station,tipX,tipY){
      const y=m[station]+gap/4;
      const start=right(530);
      const note=gauge+'t × '+stock+' × '+span+'L';
      const width=Array.from(note).reduce((sum,ch)=>sum+
        (ch==='×'?.584:'t .'.includes(ch)?.278:.556),0)*46;
      label(start+name.length*47/2,y,name,47);
      label(start+width/2,y-67,note,46);
      thin(right(480),y,right(65),y);
      lead(right(65),y,tipX,tipY);
    }
    bladeNote('攪拌羽根',wingThickness,175,wingSpan,3,radius-70,wingRoot-13*wingThickness/36);
    bladeNote('共回り羽根',wingThickness,170,counterSpan,5,radius-80,mid(5));
    bladeNote('掘削羽根',cutterThickness,190,wingSpan,11,radius-71,256);

    // 主軸外径は固定。素材長は材料取りの値であり、正面図の基準長とは別。
    // 正面図と同じ実寸の断面を右側の引出線の間に置く。
    const cx=right(705), cy=mid(7)+48;
    if(shaftIncluded){
      const bore=shaftInnerDiameter/2;
      circle(cx,cy,shaft);
      circle(cx,cy,bore);
      line(cx-115,cy,cx+115,cy,'AXIS');
      line(cx,cy-115,cx,cy+115,'AXIS');
      // 45度のハッチングは内周で切り、穴には入れない。
      for(let offset=-80;offset<=80;offset+=20){
        const point=t=>[cx+(t-offset)*Math.SQRT1_2,cy+(t+offset)*Math.SQRT1_2];
        const outer=Math.sqrt(shaft*shaft-offset*offset);
        const inner=Math.sqrt(Math.max(0,bore*bore-offset*offset));
        if(inner===0)line(...point(-outer),...point(outer),'NOTE');
        else if(outer-inner>=5){
          line(...point(-outer),...point(-inner),'NOTE');
          line(...point(inner),...point(outer),'NOTE');
        }
      }
      // Explicit dashes preserve the bore outline in R12 DXF as well as SVG.
      // Break around the label, hatch marks and dimension leaders.
      for(const x of [-bore,bore]){
        const hidden=(lo,hi)=>{
          const n=Math.max(1,Math.round((hi-lo)/44));
          const unit=(hi-lo)/(n-.38);
          for(let i=0;i<n;i++)line(x,lo+i*unit,x,lo+(i+.62)*unit,'NOTE');
        };
        hidden(wingRoot+5,mid(2)-36);
        hidden(mid(2)+36,m[2]-5);
        hidden(m[5]+41,m[4]+2);
        hidden(mid(7)+65,m[6]-41);
        hidden(m[9]+41,mid(7)-65);
      }
      label(cx,cy+165,'主軸パイプ断面',47);
      label(cx,cy-163,'肉厚 '+shaftThickness+' mm',49);
      label(cx,cy-229,'外径 φ190.7',45);
      label(cx,cy-294,'内径 φ'+shaftInnerDiameter,45);
      label(cx,cy-359,'素材長 '+shaftLength+' mm',45);
    }else{
      label(cx,cy,'主軸パイプは明細対象外',44);
      label(cx,cy-67,'正面図は参考形状',43);
    }

    // This projection is not a cut list. Quantities and costing are handled
    // separately, never inferred from the drawn contours or the two-hole inset.
    return {entities,spec:{shape:'head',width:diameter,height:length,thickness:0,
        diameter,length,wingThickness,cutterThickness,gap,wingSpan,counterSpan,cutterSpan:wingSpan,
        shaftThickness,shaftLength,shaftIncluded,shaftInnerDiameter},
      summary:title+' 共回り防止付　羽根'+wingThickness+'t・掘削'+cutterThickness+'t　'+
        (shaftIncluded?'主軸肉厚 '+shaftThickness+' mm':'主軸は明細対象外')+'（見積参考図）',
      base:'改良ヘッド',area:0,perimeter:0,holes:0};
  };
})();


/* SVG preview in model units. Surface data never passes through an HTML parser. */
(() => {
  'use strict';
  const get=id=>document.getElementById(id), board=get('board'), stage=get('stage');
  const ns='http://www.w3.org/2000/svg', rad=Math.PI/180;
  function el(name,attrs={},parent=board) {
    const node=document.createElementNS(ns,name);
    for (const [key,value] of Object.entries(attrs)) node.setAttribute(key,String(value));
    parent.appendChild(node);
    return node;
  }
  const pressed=id=>get(id).getAttribute('aria-pressed')==='true';
  const grid=el('g',{'class':'paperGrid','pointer-events':'none',fill:'none'});
  const content=el('g',{'pointer-events':'none'});
  const styles={
    PART:['#193449',1.28], AXIS:['#b75954',.95], DIM:['#235eb9',.84],
    NOTE:['#16374f',1.2], LINE:['#14777d',1.15]
  };
  const classic=()=>document.body.classList.contains('classic');
  const classicStyles={
    PART:['#171717',1.3], LINE:['#171717',1.3], NOTE:['#171717',1.3],
    AXIS:['#bf3030',.88], DIM:['#164ad2',1]
  };
  const state={model:null,scale:1,zoom:1,x:0,y:0,w:1,h:1,frozen:false};
  // Measure in the original millimetre coordinates. Only the pick tolerance
  // and the size of the red marks are specified in screen pixels.
  function snapIndex(entities) {
    const nodes=[];
    function add(x,y,kind,span=Infinity){
      if(Number.isFinite(x)&&Number.isFinite(y))nodes.push({x,y,kind,span});
    }
    for(const e of entities){
      if(e.layer==='NOTE'||e.layer==='AXIS')continue;
      if(e.type==='line'){
        const dx=e.x2-e.x1,dy=e.y2-e.y1;
        if(e.layer==='DIM'){
          // Do not pull the cursor onto arrow wings or sloping leaders.
          if(dx&&dy)continue;
          add(e.x1,e.y1,'寸法端');add(e.x2,e.y2,'寸法端');
        }else{
          add(e.x1,e.y1,'端点');add(e.x2,e.y2,'端点');
          add(e.x1+dx/2,e.y1+dy/2,'中点',Math.hypot(dx,dy));
        }
      }else if(e.type==='arc'||e.type==='circle'){
        const arc=e.type==='arc',sweep=((e.end-e.start)%360+360)%360;
        const at=(a,kind)=>add(e.x+e.r*Math.cos(a*rad),e.y+e.r*Math.sin(a*rad),kind);
        if(arc){at(e.start,'端点');at(e.end,'端点');}
        else add(e.x,e.y,'中心');
        for(const a of [0,90,180,270]){
          if(!arc||((a-e.start)%360+360)%360<=sweep)at(a,arc?'円弧':'円周');
        }
      }else if(e.type==='point')add(e.x,e.y,'点');
    }
    nodes.sort((a,b)=>a.x-b.x);
    return (p,k,radius)=>{
      let lo=0,hi=nodes.length;
      const range=radius/k;
      while(lo<hi){
        const i=(lo+hi)>>>1;
        if(nodes[i].x<p.x-range)lo=i+1;else hi=i;
      }
      let best=null,score=Infinity;
      for(let i=lo;i<nodes.length&&nodes[i].x<=p.x+range;i++){
        const n=nodes[i];
        if(n.span*k<10||Math.abs(n.y-p.y)>range)continue;
        const d=Math.hypot(n.x-p.x,n.y-p.y)*k;
        if(d>radius)continue;
        const s=d+(n.kind==='寸法端'?2:n.kind==='中点'?0.6:0);
        if(s<score){best=n;score=s;}
      }
      return best;
    };
  }

  function createRuler(){
    const button=get('measure');
    const red='#d41321';
    let active=false,first=null,last=null,hover=null,press=null,find=null;
    let panel,value,badge,help,guides;
    function mount(){
      guides=el('g',{id:'measure-guides','pointer-events':'none','aria-hidden':true});
      panel=document.createElement('div');
      panel.id='measure-readout';
      panel.setAttribute('role','status');
      panel.setAttribute('aria-atomic','true');
      value=document.createElement('strong');
      badge=document.createElement('span');
      help=document.createElement('div');
      panel.append(value,badge,help);
      stage.append(panel);
      const style=document.createElement('style');
      style.textContent=`
        #measure-readout{position:absolute;z-index:2;left:8px;top:8px;max-width:calc(100% - 16px);
          box-sizing:border-box;padding:6px 10px;pointer-events:none;user-select:none;
          color:#293844;background:rgba(255,255,255,.96);border:1px solid #d7dfe2;
          border-left:4px solid #d41321;border-radius:5px;box-shadow:0 2px 7px #15273519;
          font:600 12px/1.5 -apple-system,BlinkMacSystemFont,"Yu Gothic",sans-serif;
          font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
        #measure-readout strong{font-size:18px;color:#a90d18;vertical-align:middle}
        #measure-readout span{display:inline-block;padding:1px 5px;margin-left:7px;
          color:#9e101a;background:#ffebec;font-size:12px;vertical-align:middle;border-radius:3px}
        #measure-readout span:empty{display:none}
        @media(max-width:600px){
          #measure-readout{top:4px;left:4px;max-width:calc(100% - 8px);padding:3px 6px;font-size:11px}
          #measure-readout strong{font-size:15px}
          #measure-readout span{font-size:11px}
          #measure-readout.compact div{display:none}
        }
        @media print{#measure-guides,#measure-readout{display:none!important}}
      `;
      document.head.append(style);
    }
    function locate(ev){
      const p=point(ev.clientX,ev.clientY);
      if(ev.shiftKey)return p;
      if(!find){
        const cad=globalThis.CadClassic;
        find=snapIndex(state.model.entities.filter(e=>
          (!cad||cad.levelVisible(e))&&(e.layer!=='DIM'||pressed('dim'))));
      }
      return find(p,scale(),ev.pointerType==='touch'?18:11)||p;
    }
    function mark(p,k){
      const r=5/k,attrs={fill:'none',stroke:red,'stroke-width':2/k};
      if(p.kind)el('rect',{...attrs,x:p.x-r,y:-p.y-r,width:2*r,height:2*r},guides);
      else el('circle',{...attrs,cx:p.x,cy:-p.y,r:r*.7},guides);
    }
    function arrows(a,b,d,k){
      const line={x1:a.x,y1:-a.y,x2:b.x,y2:-b.y,'vector-effect':'non-scaling-stroke'};
      el('line',{...line,stroke:'#fff','stroke-width':4},guides);
      el('line',{...line,stroke:red,'stroke-width':2.2},guides);
      const angle=Math.atan2(a.y-b.y,b.x-a.x)/rad;
      // For a very short gap the triangles fit outside the two points.
      const flip=d*k<28?180:0;
      function tip(p,rotation){
        el('polygon',{points:'0,0 13,-4.5 10,0 13,4.5',fill:red,
          transform:'translate('+p.x+' '+(-p.y)+') rotate('+(rotation+flip)+') scale('+(1/k)+')'},guides);
      }
      tip(a,angle);tip(b,angle+180);
    }
    const label=n=>String(+n.toFixed(3));
    function show(node,text){if(node.textContent!==text)node.textContent=text;}
    function paint(){
      if(!active||!state.model)return;
      if(!panel)mount();
      panel.hidden=false;
      guides.replaceChildren();
      // A second finger turns the gesture into a pinch. Preserve the
      // completed distance until a new single-point pick is committed.
      const restarting=last&&press;
      const a=restarting?press.start:first||press?.start,b=restarting?hover:last||hover;
      const k=scale(),d=a&&b?Math.hypot(b.x-a.x,b.y-a.y):0;
      if(d>1e-7)arrows(a,b,d,k);
      if(a)mark(a,k);
      if(b&&(d>1e-7||(!a&&b.kind)))mark(b,k);
      if(last&&!press&&hover?.kind&&hover!==last&&hover!==first)mark(hover,k);
      const src=globalThis.CadSource?.current;
      const hint=src?.image&&!src.calibrated?'　下絵は「実寸」で倍率を確認':'';
      panel.classList.toggle('compact',!!a&&!hint);
      const title=d>1e-7?'距離 '+label(d)+' mm':a?'終点を指定':'始点を指定';
      const target=b||a;
      const kind=target?.kind||'任意点';
      show(value,title);
      show(badge,last&&!press?'確定':target?kind:'自動吸着');
      show(help,(last&&!press?'次の始点を指定して再測定':a?'終点でクリックまたは離す':'2点をクリック または ドラッグ')+hint);
      if(api.report)api.report(d>1e-7?
        title+'　DX '+label(b.x-a.x)+'　DY '+label(b.y-a.y)+'　角度 '+label(Math.atan2(b.y-a.y,b.x-a.x)/rad)+'°':
        title+'　端点に自動吸着　Shiftで一時解除');
    }
    function enable(on){
      active=on;
      first=last=hover=press=find=null;
      if(button){
        button.setAttribute('aria-pressed',String(active));
        button.disabled=!state.model;
      }
      if(panel){panel.hidden=true;guides.replaceChildren();}
      paint();
    }
    function pick(p){
      if(!first||last){first=p;last=null;}
      else if(Math.hypot(first.x-p.x,first.y-p.y)>1e-7)last=p;
      press=hover=null;
      paint();
    }
    const api={
      get active(){return active;},
      get pending(){return !!(first&&!last||press);},
      enable,pick,paint,
      reset(){enable(active);},
      down(ev){
        press={id:ev.pointerId,x:ev.clientX,y:ev.clientY,start:locate(ev)};
        hover=press.start;
        paint();
      },
      move(ev){
        if(press&&press.id!==ev.pointerId)return;
        hover=locate(ev);
        paint();
      },
      up(ev){
        if(!press||press.id!==ev.pointerId)return;
        const dragged=Math.hypot(ev.clientX-press.x,ev.clientY-press.y)>=(ev.pointerType==='touch'?8:4);
        if(last)first=last=null;
        if(!first&&dragged)first=press.start;
        pick(dragged?locate(ev):press.start);
      },
      interrupt(){press=hover=null;paint();},
      leave(){if(!press){hover=null;paint();}}
    };
    if(button){
      button.addEventListener('click',()=>enable(!active));
      window.addEventListener('keydown',ev=>{
        if(active&&ev.key==='Escape'&&!ev.isComposing&&!document.querySelector('dialog[open]'))enable(false);
      });
    }
    return api;
  }
  const ruler=createRuler();
  const circlePath=(x,y,r)=>'M '+(x+r)+' '+(-y)+' a '+r+' '+r+' 0 1 0 '+(-2*r)+' 0 a '+r+' '+r+' 0 1 0 '+(2*r)+' 0 Z ';
  function metalFill(s) {
    const w=s.width,h=s.height??w,r=s.corner||0;
    const arc=' A '+r+' '+r+' 0 0 0 ';
    let d=s.shape==='disc'?circlePath(w/2,h/2,w/2):r?
      'M '+r+' 0 H '+(w-r)+arc+w+' '+(-r)+' V '+(r-h)+arc+(w-r)+' '+(-h)+
      ' H '+r+arc+'0 '+(r-h)+' V '+(-r)+arc+r+' 0 Z ':
      'M 0 0 H '+w+' V '+(-h)+' H 0 Z ';
    for (const b of s.holes||[])d+=circlePath(b.x,b.y,b.d/2);
    for (const slot of s.slots||[]) {
      const a=(slot.angle||0)*rad, u=Math.cos(a),v=Math.sin(a);
      const half=(slot.length-slot.width)/2,cap=slot.width/2;
      const p=(s,n)=>(slot.x+u*half*s-v*cap*n)+' '+(-slot.y-v*half*s-u*cap*n);
      const round=' A '+cap+' '+cap+' 0 0 0 ';
      d+='M '+p(-1,-1)+' L '+p(1,-1)+round+p(1,1)+' L '+p(-1,1)+round+p(-1,-1)+' Z ';
    }
    el('path',{d,fill:'#398ad0','fill-opacity':.095,'fill-rule':'evenodd',class:'metalFill'},content);
  }
  function draw(e,parent) {
    if(e.type==='mask'){
      el('rect',{x:e.x,y:-(e.y+e.h),width:e.w,height:e.h,fill:'#fff',stroke:'none'},parent);return;
    }
    if(e.type==='image'){
      el('image',{x:e.x,y:-(e.y+e.h),width:e.w,height:e.h,href:e.url,opacity:e.opacity??1,preserveAspectRatio:'none'},parent);
      return;
    }
    const palette=classic()?classicStyles:styles;
    const [color,stroke]=palette[e.layer]||palette.LINE;
    const level=Number.isInteger(e.level)&&e.level>=0&&e.level<=15?{'data-level':e.level}:{};
    if(e.type==='text') {
      const node=el('text',{...level,transform:'translate('+e.x+' '+(-e.y)+') rotate('+(-(e.angle||0))+')',
        'text-anchor':'middle','dominant-baseline':'central',fill:color,
        'font-size':e.h*(e.layer==='DIM'?1.14:1),'font-weight':e.layer==='DIM'?550:500,
        'font-family':'Arial, "Hiragino Sans", "Yu Gothic", "Noto Sans CJK JP", sans-serif'},parent);
      if(e.textWidth>0){node.setAttribute('textLength',e.textWidth);node.setAttribute('lengthAdjust','spacingAndGlyphs');}
      node.textContent=e.text;
      return;
    }
    const attr={...level,fill:'none',stroke:color,'stroke-width':stroke,'vector-effect':'non-scaling-stroke',
      'stroke-linecap':'round','stroke-linejoin':'round'};
    if(e.dashed)attr['stroke-dasharray']='6 3';
    if(e.layer==='AXIS')attr['stroke-dasharray']='10 3.8 1.8 3.8';
    if(e.type==='line')el('line',{...attr,x1:e.x1,y1:-e.y1,x2:e.x2,y2:-e.y2},parent);
    if(e.type==='circle')el('circle',{...attr,cx:e.x,cy:-e.y,r:e.r},parent);
    if(e.type==='arc') {
      const at=a=>(e.x+e.r*Math.cos(a*rad))+' '+(-e.y-e.r*Math.sin(a*rad));
      const major=((e.end-e.start)%360+360)%360>180?1:0;
      el('path',{...attr,d:'M '+at(e.start)+' A '+e.r+' '+e.r+' 0 '+major+' 0 '+at(e.end)},parent);
    }
  }
  function render(model) {
    content.replaceChildren();
    const rubber=board.querySelector('g#rubber');
    if(rubber&&rubber!==board.lastElementChild)board.appendChild(rubber);
    if(!model)return;
    if(!classic()&&model.spec&&!['free','assembly','head'].includes(model.spec.shape))metalFill(model.spec);
    const groups=Object.create(null);
    for (const key of ['PART','LINE','AXIS','DIM','NOTE']) {
      const attrs={'data-layer':key};
      if ((key==='AXIS'||key==='DIM')&&!pressed(key.toLowerCase()))attrs.display='none';
      groups[key]=el('g',attrs,content);
    }
    for(const e of model.entities) {
      if(e.type==='image'){draw(e,content);content.prepend(content.lastChild);continue;}
      if(e.type==='mask'){draw(e,content);content.insertBefore(content.lastChild,groups.PART);continue;}
      if(/^L[0-9A-F]$/i.test(e.layer)&&!groups[e.layer])
        groups[e.layer]=el('g',{'data-layer':e.layer},groups.LINE);
      draw(e,groups[e.layer]||groups.LINE);
    }
  }
  function paper(x0,y0,w,h,scale) {
    grid.replaceChildren();
    if(!pressed('grid'))return;
    const unit=22/scale, base=Math.pow(10,Math.floor(Math.log10(unit)));
    const step=base*[1,2,5,10].find(n=>n*base>=unit);
    if(!Number.isFinite(step)||!(step>0))return;
    const paths=['',''];
    for(let i=Math.ceil(x0/step),last=Math.floor((x0+w)/step),n=0;i<=last&&n<1200;i++,n++)
      paths[i%5===0?1:0]+='M '+(i*step)+' '+y0+' v '+h+' ';
    for(let i=Math.ceil(y0/step),last=Math.floor((y0+h)/step),n=0;i<=last&&n<1200;i++,n++)
      paths[i%5===0?1:0]+='M '+x0+' '+(i*step)+' h '+w+' ';
    paths.forEach((d,i)=>el('path',{d,stroke:'#567797','stroke-width':i?.8:.62,
      'stroke-opacity':i?.126:.083,'vector-effect':'non-scaling-stroke'},grid));
  }
  function update() {
    const v=state;
    const k=v.zoom*v.scale, w=v.w/k,h=v.h/k;
    const x=v.x-w/2,y=v.y-h/2;
    board.setAttribute('viewBox',[x,y,w,h].join(' '));
    paper(x,y,w,h,k);
    get('ratio').textContent=Math.round(v.zoom*100)+'%';
    get('in').disabled=!v.model||v.zoom>=128;
    get('out').disabled=!v.model||v.zoom<=.25;
    get('fit').disabled=!v.model;
    ruler.paint();
  }
  function measure(reset) {
    const vp=board.getBoundingClientRect();
    const w=vp.width||stage.clientWidth||800,h=vp.height||stage.clientHeight||500;
    const v=state;
    v.w=w;v.h=h;
    if (!reset && v.frozen) {update(); return;}
    if(reset)v.frozen=false;
    let box=content.getBBox();
    if (v.model && !box.width && !box.height)box={x:0,y:-280,width:400,height:280};
    if (v.model && (box.width>0 || box.height>0)) {
      v.scale=Math.min(box.width?w*.95/Math.max(3590,box.width):Infinity,box.height?h*.92/Math.max(2475,box.height):Infinity);
      if (reset) {v.x=box.x+box.width/2; v.y=box.y+box.height/2;}
    } else {
      v.scale=1; v.x=0;v.y=0;
    }
    if(reset)v.zoom=1;
    update();
  }
  function fit(){measure(true);}
  const readout=(x,y)=>{
    const f=n=>(Math.abs(n)<.05?0:n).toFixed(1);
    get('xy').textContent='X '+f(x)+'　Y '+f(y);
  };
  function setModel(model,keepView=false) {
    const preserve=!!(keepView&&state.model&&model);
    state.model=model;
    render(model);
    ruler.reset();
    if(preserve) {state.frozen=true;return;}
    readout(0,0);
    fit();
  }
  function zoom(factor,dx=0,dy=0) {
    const v=state;
    if (!v.model||!(factor>0))return;
    const old=v.zoom;
    v.zoom=Math.max(.25,Math.min(128,v.zoom*factor));
    const move=(1/old-1/v.zoom)/v.scale;
    v.x+=dx*move;v.y+=dy*move;
    update();
  }
  function relative(x,y) {
    const b=board.getBoundingClientRect();
    return [x-b.left-b.width/2,y-b.top-b.height/2];
  }
  function scale() {
    const m=board.getScreenCTM();
    return m&&Math.hypot(m.a,m.b)||state.scale*state.zoom;
  }
  function point(x,y) {
    const m=board.getScreenCTM();
    if(m){
      const det=m.a*m.d-m.b*m.c;
      const dx=x-m.e,dy=y-m.f;
      if(det)return {x:(dx*m.d-dy*m.c)/det,y:(dx*m.b-dy*m.a)/det};
    }
    const [dx,dy]=relative(x,y),k=state.scale*state.zoom;
    return {x:state.x+dx/k,y:-state.y-dy/k};
  }
  function position(x,y) {
    const p=point(x,y);
    readout(p.x,p.y);
  }
  for(const id of ['grid','axis','dim'])get(id).addEventListener('click',()=>{
    const next=!pressed(id);
    get(id).setAttribute('aria-pressed',String(next));
    if(id==='grid'){update();return;}
    const g=content.querySelector('[data-layer="'+id.toUpperCase()+'"]');
    if(g)g.setAttribute('display',next?'inline':'none');
    if(id==='dim')ruler.reset();
    if(!classic()&&state.zoom===1)fit();
  });
  get('fit').addEventListener('click',fit);
  get('in').addEventListener('click',()=>zoom(1.25));
  get('out').addEventListener('click',()=>zoom(.8));
  board.addEventListener('dblclick',()=>{if(!classic()&&!ruler.active)fit();});
  board.addEventListener('wheel',ev=>{
    if (!state.model)return;
    ev.preventDefault();
    const delta=ev.deltaY*(ev.deltaMode===1?16:ev.deltaMode===2?state.h:1);
    zoom(Math.exp(-Math.max(-180,Math.min(180,delta))*(ev.ctrlKey?.008:.0024)),...relative(ev.clientX,ev.clientY));
    if(ruler.active&&!panning)ruler.move(ev);
    position(ev.clientX,ev.clientY);
  },{passive:false});
  board.style.touchAction='none';
  board.style.userSelect='none';
  board.style.cursor='crosshair';
  const pointers=new Map();
  let space=false, blockClick=false, panning=false;
  const idleCursor=()=>{board.style.cursor=space?'grab':'crosshair';};
  window.addEventListener('keydown',ev=>{
    if((!classic()&&!ruler.active)||ev.code!=='Space'||ev.altKey||ev.metaKey||ev.ctrlKey)return;
    if(ev.target.closest?.('input,textarea,select,[contenteditable],dialog'))return;
    if(ev.target.closest?.('button')&&!board.matches(':hover'))return;
    ev.preventDefault();
    space=true;
    if(!panning)idleCursor();
  });
  window.addEventListener('keyup',ev=>{
    if(ev.code==='Space'){space=false;if(!panning)idleCursor();}
  });
  window.addEventListener('blur',()=>{
    space=false;panning=false;pointers.clear();idleCursor();
    if(ruler.active)ruler.interrupt();
  });
  const between=()=>{
    const [a,b]=pointers.values();
    return b?{x:(a.x+b.x)/2,y:(a.y+b.y)/2,d:Math.hypot(a.x-b.x,a.y-b.y)}:{...a,d:0};
  };
  board.addEventListener('pointerdown',ev=>{
    if(!state.model||ev.button>1||pointers.size>=2)return;
    if(!pointers.size)blockClick=false;
    const pan=(!classic()&&!ruler.active)||space||ev.button===1||pointers.size>0;
    if(ruler.active){
      if(ev.ctrlKey&&ev.button===0&&ev.pointerType==='mouse')return;
      if(!pan){
        pointers.set(ev.pointerId,{x:ev.clientX,y:ev.clientY});
        board.setPointerCapture(ev.pointerId);
        blockClick=true;
        ev.preventDefault();
        ruler.down(ev);
        return;
      }
      ruler.interrupt();
    }
    if(!pan&&ev.pointerType!=='touch')return;
    pointers.set(ev.pointerId,{x:ev.clientX,y:ev.clientY});
    if(!pan)return;
    panning=true;
    ev.preventDefault();
    if(classic()){blockClick=true;ev.stopImmediatePropagation();}
    board.setPointerCapture(ev.pointerId);
    board.style.cursor='grabbing';
  },true);
  board.addEventListener('click',ev=>{
    if((classic()&&blockClick)||ruler.active){ev.preventDefault();ev.stopImmediatePropagation();blockClick=false;}
  },true);
  board.addEventListener('pointermove',ev=>{
    if(!state.model)return;
    if(panning&&pointers.has(ev.pointerId)){
      const old=between(),k=state.scale*state.zoom;
      pointers.set(ev.pointerId,{x:ev.clientX,y:ev.clientY});
      const now=between();
      state.x+=(old.x-now.x)/k;
      state.y+=(old.y-now.y)/k;
      if(old.d>1 && now.d>1)zoom(now.d/old.d,...relative(now.x,now.y));
      else update();
    }else if(ruler.active&&!panning)ruler.move(ev);
    position(ev.clientX,ev.clientY);
  });
  for (const type of ['pointerup','pointercancel','lostpointercapture']) board.addEventListener(type,ev=>{
    if(!pointers.delete(ev.pointerId))return;
    if(ruler.active&&!panning){
      if(type==='pointerup')ruler.up(ev);
      else ruler.interrupt();
    }
    if(!pointers.size){panning=false;idleCursor();}
  });
  board.addEventListener('pointerleave',()=>{
    if(!pointers.size){readout(0,0);if(ruler.active)ruler.leave();}
  });
  if(typeof ResizeObserver!=='undefined')new ResizeObserver(()=>measure(false)).observe(board);
  else window.addEventListener('resize',()=>measure(false));
  globalThis.CadPreview={draw,setModel,fit,point,scale,ruler,zoomBy:factor=>zoom(factor)};
})();

/* Jw_cad 用 DXF R12 / AC1009. Model coordinates: millimetres, +Y upwards. */
(() => {
  'use strict';
  const palette = { WALL:7, DOOR:1, WINDOW:5, DIM:5, NOTE:7, PART:7, LINE:7, AXIS:1 };
  const radians = angle => angle * Math.PI / 180;
  const normal = a => ((a % 360) + 360) % 360;
  let cp932;
  function codeTable() {
    if (cp932) return cp932;
    let decoder;
    try { decoder = new TextDecoder('shift_jis'); }
    catch { throw new Error('日本語のDXF出力には、新しいSafariまたはChromeをご利用ください。'); }
    const map = new Map();
    const pair = new Uint8Array(2);
    const remember = (bytes, code) => {
      const ch = decoder.decode(bytes);
      if (ch.length === 1 && ch !== '\ufffd' && !map.has(ch)) map.set(ch, code);
    };
    for (let i = 0xa1; i <= 0xdf; i++) remember(Uint8Array.of(i), i);
    for (let a = 0x81; a <= 0xfc; a++) {
      if (a > 0x9f && a < 0xe0) continue;
      pair[0] = a;
      for (let b = 0x40; b <= 0xfc; b++) {
        if (b === 0x7f) continue;
        pair[1] = b;
        remember(pair, (a << 8) + b);
      }
    }
    cp932 = map;
    return map;
  }
  // The internal strings below hold one byte in each code unit, including
  // multibyte labels. Encoding the complete DXF as UTF-8 would corrupt them.
  function encodedLabel(value) {
    if (typeof value !== 'string' || !value.trim()) throw new Error('空の文字はDXFに書き出せません。');
    let bytes = '';
    for (const ch of value.normalize('NFC')) {
      const u = ch.codePointAt(0);
      if (u < 32 || u === 127) throw new Error('文字列の改行やタブを取り除いてください。');
      if (u < 127) bytes += ch;
      else {
        const code = codeTable().get(ch);
        if (code == null) throw new Error('「' + ch + '」はDXFの日本語文字コード（Shift_JIS）で表せません。別の文字に置き換えてください。');
        if (code > 255) bytes += String.fromCharCode(code >> 8);
        bytes += String.fromCharCode(code & 255);
      }
      if (bytes.length > 250) throw new Error('DXFの文字列が長すぎます。全角125字程度までに分けてください。');
    }
    return bytes;
  }
  function numeric(n) {
    if (!Number.isFinite(n) || Math.abs(n) > 1e14) throw new Error('DXFに書き出す座標・寸法・角度を確認してください。');
    const s = n.toFixed(9).replace(/\.?0+$/, '');
    return s === '-0' ? '0' : s;
  }
  globalThis.exportDXF = function exportDXF(entities) {
    if (!Array.isArray(entities) || !entities.length) throw new Error('書き出す図形がありません。');
    const layers = new Set(['0']);
    let xMin = Infinity, yMin = Infinity, xMax = -Infinity, yMax = -Infinity;
    const include = (x, y) => {
      xMin = Math.min(xMin, x); xMax = Math.max(xMax, x);
      yMin = Math.min(yMin, y); yMax = Math.max(yMax, y);
    };
    const body = [], head = [];
    const write = (out, ...pairs) => {
      for (let i = 0; i < pairs.length; i += 2) {
        const v = pairs[i + 1];
        out.push(String(pairs[i]).padStart(3), typeof v === 'string' ? v : numeric(v));
      }
    };
    const tag = (...pairs) => write(head, ...pairs);
    const add = (...pairs) => write(body, ...pairs);
    for (const e of entities) {
      if (!e || !['line', 'arc', 'circle', 'text'].includes(e.type))
        throw new Error('DXFに未対応の図形が含まれています。');
      const layer = e.layer || '0';
      if (typeof layer !== 'string' || !/^[A-Za-z0-9_-]{1,31}$/.test(layer))
        throw new Error('DXFのレイヤー名は英数字・ハイフン・下線の31文字以内です。');
      layers.add(layer);
      add(0, e.type.toUpperCase(), 8, layer);
      const { x1, y1, x2, y2, x, y, r, h } = e;
      if (e.type === 'line') {
        if (![x1, y1, x2, y2].every(Number.isFinite)) throw new Error('線の始点・終点を確認してください。');
        add(10, x1, 20, y1, 30, 0, 11, x2, 21, y2, 31, 0);
        include(x1, y1); include(x2, y2);
        continue;
      }
      if (![x,y].every(Number.isFinite)) throw new Error('図形の中心座標を確認してください。');
      add(10, x, 20, y, 30, 0);
      if (e.type === 'text') {
        const angle = e.angle ?? 0;
        if (!Number.isFinite(h) || h <= 0 || !Number.isFinite(angle)) throw new Error('文字の高さ・角度を確認してください。');
        const label = encodedLabel(e.text);
        add(40, h, 1, label, 50, normal(angle), 41, 1, 7, 'STANDARD', 72, 1, 11, x, 21, y, 31, 0, 73, 2);
        const c = Math.abs(Math.cos(radians(angle))), s = Math.abs(Math.sin(radians(angle)));
        const halfW = label.length * h * 0.33, halfH = h * 0.65;
        const dx = c * halfW + s * halfH, dy = s * halfW + c * halfH;
        include(x - dx, y - dy); include(x + dx, y + dy);
      } else {
        if (!Number.isFinite(r) || r <= 0) throw new Error('円と円弧の半径は正の値にしてください。');
        add(40, r);
        if (e.type === 'circle') {
          include(x - r, y - r); include(x + r, y + r);
        } else {
          if (![e.start, e.end].every(Number.isFinite)) throw new Error('円弧の開始角と終了角を確認してください。');
          const start = normal(e.start), end = normal(e.end), sweep = normal(end - start);
          if (numeric(start) === numeric(end)) throw new Error('一周する円弧には円を使ってください。');
          add(50, start, 51, end);
          for (const a of [start, end, 0, 90, 180, 270]) {
            if (a === start || a === end || normal(a - start) <= sweep)
              include(x + r * Math.cos(radians(a)), y + r * Math.sin(radians(a)));
          }
        }
      }
    }
    const w = xMax - xMin, h = yMax - yMin;
    const cx = (xMin + xMax) / 2, cy = (yMin + yMax) / 2;
    const pad = Math.max(1, w, h) * 0.06;
    const viewHeight = Math.max(h, w / 1.333333333) + 2 * pad;
    // R12 predates $INSUNITS. All geometry is 1:1, one drawing unit per mm.
    tag(0,'SECTION', 2,'HEADER', 9,'$ACADVER', 1,'AC1009', 9,'$DWGCODEPAGE', 3,'ANSI_932',
        9,'$INSBASE', 10,0, 20,0, 30,0,
        9,'$EXTMIN', 10,xMin, 20,yMin, 30,0, 9,'$EXTMAX', 10,xMax, 20,yMax, 30,0,
        9,'$LIMMIN', 10,xMin-pad, 20,yMin-pad, 9,'$LIMMAX', 10,xMax+pad, 20,yMax+pad,
        9,'$LUNITS', 70,2, 9,'$LUPREC', 70,3, 9,'$AUNITS', 70,0,
        9,'$TEXTSTYLE', 7,'STANDARD', 9,'$CLAYER', 8,'0',
        0,'ENDSEC', 0,'SECTION', 2,'TABLES');
    const table = (name, n) => tag(0,'TABLE', 2,name, 70,n);
    const endTable = () => tag(0,'ENDTAB');
    table('VPORT', 1);
    tag(0,'VPORT', 2,'*ACTIVE', 70,0, 10,0, 20,0, 11,1, 21,1, 12,cx, 22,cy,
        13,0, 23,0, 14,1, 24,1, 15,1, 25,1, 16,0, 26,0, 36,1, 17,0, 27,0, 37,0,
        40,viewHeight, 41,1.333333333, 42,50, 43,0, 44,0, 50,0, 51,0,
        71,0, 72,1000, 73,1, 74,3, 75,0, 76,0, 77,0, 78,0);
    endTable();
    table('LTYPE', 3);
    for (const name of ['BYBLOCK','BYLAYER','CONTINUOUS'])
      tag(0,'LTYPE', 2,name, 70,0, 3,name === 'CONTINUOUS' ? 'Solid line' : '', 72,65, 73,0, 40,0);
    endTable();
    table('LAYER', layers.size);
    for (const layer of layers)
      tag(0,'LAYER', 2,layer, 70,0, 62,Object.prototype.hasOwnProperty.call(palette, layer) ? palette[layer] : 7, 6,'CONTINUOUS');
    endTable();
    table('STYLE', 1);
    tag(0,'STYLE', 2,'STANDARD', 70,0, 40,0, 41,1, 50,0, 71,0, 42,2.5, 3,'txt.shx', 4,'extfont2.shx');
    endTable();
    tag(0,'ENDSEC', 0,'SECTION', 2,'BLOCKS', 0,'ENDSEC', 0,'SECTION', 2,'ENTITIES');
    const data = head.join('\r\n') + '\r\n' + body.join('\r\n') + '\r\n  0\r\nENDSEC\r\n  0\r\nEOF\r\n';
    const bytes = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i++) bytes[i] = data.charCodeAt(i);
    return bytes;
  };
})();

// The estimate and drawing share one validated input snapshot. Drafts stay in this browser or in a user-selected file.
(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  const dims=['diameter','length','wingThickness','cutterThickness'];
  // v1: fixed order shared with the contact form. Both pages calculate the total locally.
  const headVersion='#head-v1=';
  const fields=[...dims,'quantity','price','markup','workers','days','labor','misc'];
  const standard=Object.fromEntries(dims.map(id=>[id,Number($(id).defaultValue)]));
  const practice=document.documentElement.hasAttribute('data-practice');
  const isPublic=!practice&&document.documentElement.hasAttribute('data-public');
  const number=n=>n.toLocaleString('ja-JP');
  const yen=n=>'¥'+number(n);
  const kg=n=>n.toFixed(2);
  const show=(id,s)=>{$(id).textContent=s;};
  let current=null, key='', model=null, timer;
  globalThis.HeadUI={get current(){return current;}};
  globalThis.CadApp={get model(){return model;}};
  function message(s){
    clearTimeout(timer);show('toast',s);$('toast').hidden=false;
    timer=setTimeout(()=>$('toast').hidden=true,4800);
  }
  function problem(id,s=''){$(id).hidden=!s;show(id,s);}
  function ranges(){
    for(const id of dims.slice(0,2)){
      const r=$(id+'Range');
      if($(id).validity.valid)r.value=$(id).value;
      r.style.setProperty('--progress',(r.value-r.min)/(r.max-r.min)*100+'%');
    }
  }
  const bom=globalThis.HeadBOM;
  const shaft=$('shaftThickness');
  const inputNames=['shaftThickness','wingThickness','wingThickness','cutterThickness'];
  const choices={buy:'購入品',pipe:'パイプ',plate:'鋼板',kg:'重量指定'};
  let edits=[],removed=[],layout=null;
  // A blank number is a work in progress. It must not turn into null,
  // which means "calculate from dimensions / shared unit price".
  function estimateFormat(bom,names){
    const format='tannai-head-estimate';
    function pack(values,edits,removed){
      return JSON.stringify({format,version:1,values,edits,removed:removed.slice(-27)},
        (key,value)=>Number.isNaN(value)?'':value);
    }
    function unpack(text){
      const fail=()=>{throw Error('見積ファイルの形式を確認してください。');};
      if(typeof text!=='string'||text.length>131072)fail();
      const doc=JSON.parse(text);
      if(doc?.format!==format||doc.version!==1||!doc.values||!Array.isArray(doc.edits)||
        doc.edits.length>27||!Array.isArray(doc.removed)||doc.removed.length>27)fail();
      const values={};
      for(const id of names){
        const v=doc.values[id];
        if(typeof v!=='string'||v.length>128||(v!==''&&
          (!/^-?(?:\d+|\d*\.\d+)(?:e[+-]?\d+)?$/i.test(v)||!Number.isFinite(Number(v)))))fail();
        values[id]=v;
      }
      function row(entry){
        if(!Array.isArray(entry)||![1,7,8].includes(entry.length))fail();
        const id=entry[0],kind=entry[7];
        if(!Number.isInteger(id)||id<0||id>26)fail();
        if(id<7){
          if(entry.length===1)return entry;
          if(entry.length!==7)fail();
        }else if(entry.length!==8||!['plate','pipe','buy','kg'].includes(kind))fail();
        const free=kind==='buy'||kind==='kg';
        return entry.map((v,k)=>{
          if(k===0||k===7)return v;
          if(id<7&&v===null)return null;
          if(k===1||(free&&k===3)){
            if(typeof v!=='string'||v.length>(k===1?20:32)||/[\r\n]/.test(v))fail();
            return v;
          }
          if(free&&(k===5||(k===4&&kind==='buy'))){if(v!==null)fail();return null;}
          if(v===null&&k===6&&kind!=='buy')return null;
          if(v==='')return NaN;
          if(!Number.isFinite(v))fail();
          return v;
        });
      }
      const edits=doc.edits.map(row);
      const removed=doc.removed.map(pair=>{
        if(!Array.isArray(pair)||pair.length!==2||!Number.isInteger(pair[0])||pair[0]<0||pair[0]>26)fail();
        const [id,old]=pair;
        if(old===null&&id<7)return [id,null];
        const prior=row(old);
        if(prior[0]!==id||prior.length===1)fail();
        if(id<7)bom.assemble({edits:[prior]});
        return [id,prior];
      });
      bom.assemble({edits});
      let count=edits.filter(e=>e[0]>=7).length;
      for(let n=removed.length-1;n>=0;n--){
        const id=removed[n][0];
        if(id>=7&&id>7+count++)fail();
      }
      return {values,edits,removed};
    }
    return {pack,unpack};
  }
  const draftNames=[...fields,'shaftThickness'];
  const codec=estimateFormat(bom,draftNames);
  const storageKey='tannai.head.estimates.v1';
  const office=!practice&&document.documentElement.dataset.office==='head';
  let sync=null;
  const site=location.hostname==='tannai-estimate-app.vercel.app'||location.pathname.endsWith('/estimate/head.html')?'app':'cad';
  const time=stamp=>new Date(stamp).toLocaleString('ja-JP',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
  const localProblem='自動保存できません。「見積を保存」でファイルを残してください。';
  let active=null,unsaved=false;
  function status(text,warn=false){
    for(const id of ['draftStatus','partSaveStatus']){
      if($(id).textContent!==text)show(id,text);
      $(id).classList.toggle('problemSave',warn);
    }
  }
  function capture(){
    return codec.pack(Object.fromEntries(draftNames.map(id=>[id,$(id).value])),edits,removed);
  }
  function shelf(){
    const raw=localStorage.getItem(storageKey);
    if(raw===null)return {selected:null,items:[]};
    const list=JSON.parse(raw);
    if(!Array.isArray(list?.items)||list.items.length>10||
       !list.items.every(item=>typeof item?.id==='string'&&/^[a-f0-9]{32}$/.test(item.id)&&
        Number.isFinite(item.at)&&typeof item.doc==='string')||
       (list.selected!==null&&!list.items.some(item=>item.id===list.selected)))throw Error();
    return list;
  }
  function store(list){
    const data=JSON.stringify(list);
    localStorage.setItem(storageKey,data);
    if(localStorage.getItem(storageKey)!==data)throw Error();
  }
  function clearHash(){
    if(location.hash.startsWith('#head'))history.replaceState(history.state,'',location.pathname+location.search);
  }
  function autosave(){
    try{
      const doc=capture(),list=shelf();
      codec.unpack(doc);
      const saved=list.items.find(item=>item.id===active?.id);
      // A second tab may have edited or removed this draft. Keep both versions.
      const reuse=saved&&saved.doc===active.doc;
      const id=reuse?saved.id:Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');
      const entry={id,doc,at:Date.now()};
      store({selected:id,items:[entry,...list.items.filter(item=>item.id!==id)].slice(0,10)});
      active=entry;
      unsaved=false;
      clearHash();
      status((current?'自動保存済み':'入力途中を自動保存済み')+'　'+time(entry.at)+'　このブラウザ');
    }catch{
      unsaved=true;
      status(localProblem,true);
    }
  }
  function applyDraft(data){
    edits=data.edits;removed=data.removed;layout=null;
    for(const id of draftNames)$(id).value=data.values[id];
    problem('linkError');
  }
  function openLocal(entry){
    const data=codec.unpack(entry.doc);
    applyDraft(data);
    active=entry;unsaved=false;
    status('下書きを復元しました　'+time(entry.at));
  }
  function canReplace(){
    return !unsaved||confirm('自動保存できていない変更があります。このまま画面を切り替えますか？');
  }
  function archive(){
    if(!canReplace())return false;
    try{
      const list=shelf();
      if(list.selected===active?.id)store({...list,selected:null});
      status('入力するとこのブラウザに自動保存');
    }catch{
      status('下書きを更新できません。以前の内容が残っている場合があります。',true);
    }
    active=null;unsaved=false;
    return true;
  }
  function describe(data){
    const values=data.values;
    const i=bom.normalized({...Object.fromEntries(draftNames.map(id=>[id,values[id]===''?NaN:Number(values[id])])),edits:data.edits});
    let total='入力途中';
    try{total=yen(globalThis.priceHeadEstimate(i).totalWithTax);}catch{ /* unfinished rows */ }
    return 'φ'+(values.diameter||'—')+' × '+(values.length||'—')+'L　主軸 '+(values.shaftThickness||'—')+' mm　'+total;
  }
  function listDrafts(){
    const box=$('draftList');
    box.replaceChildren();
    try{
      const list=shelf();
      if(!list.items.length)node(box,'p','','下書きはまだありません。');
      for(const entry of list.items){
        const line=node(box,'div','draftItem');
        const desc=node(line,'div');
        node(desc,'b','',time(entry.at)+(entry.id===active?.id?'　編集中':''));
        try{
          node(desc,'small','',describe(codec.unpack(entry.doc)));
          action(line,'開く',()=>{
            if(!canReplace())return;
            try{
              const now=shelf(),saved=now.items.find(item=>item.id===entry.id);
              if(!saved)throw Error();
              openLocal(saved);
              try{store({...now,selected:saved.id});}catch{status(localProblem,true);}
              clearHash();update(false);
              $('draftDialog').close();message('下書きを開きました。');
            }catch{listDrafts();}
          },'draftRestore');
        }catch{node(desc,'small','','この下書きは読み込めません。');}
        action(line,'削除',()=>{
          if(!confirm('この下書きを削除しますか？　削除後は一覧から戻せません。'))return;
          try{
            const now=shelf();
            if(!now.items.some(item=>item.id===entry.id&&item.doc===entry.doc)){listDrafts();return;}
            store({selected:now.selected===entry.id?null:now.selected,items:now.items.filter(item=>item.id!==entry.id)});
            if(entry.id===active?.id){
              active=null;
              status('下書きを削除しました。次の編集から新しく保存します。');
            }
            listDrafts();
          }catch{node(box,'p','','削除できませんでした。ブラウザの保存設定を確認してください。');}
        },'draftDelete');
      }
    }catch{node(box,'p','',localProblem);}
  }
  $('draftHistory').onclick=()=>{if(practice)return;listDrafts();$('draftDialog').showModal();};
  $('closeDrafts').onclick=()=>$('draftDialog').close();
  $('saveEstimate').onclick=$('saveParts').onclick=()=>{
    if(practice){
      message('保存の練習ができました。ファイルも下書きも作成していません。');
      return;
    }
    try{
      const data=capture();
      codec.unpack(data);
      const d=new Date(),two=n=>String(n).padStart(2,'0');
      const stamp=d.getFullYear()+two(d.getMonth()+1)+two(d.getDate())+'-'+two(d.getHours())+two(d.getMinutes())+two(d.getSeconds());
      save(data,'application/json','.estimate.json','改良ヘッド見積-'+stamp);
      message('見積ファイルのダウンロードを開始しました。「見積を開く」で再開できます。');
    }catch{message('見積ファイルを保存できませんでした。この画面を閉じずに入力を確認してください。');}
  };
  $('openEstimate').onclick=()=>{if(!practice)$('estimateFile').click();};
  $('estimateFile').onchange=async event=>{
    if(practice)return;
    const file=event.target.files[0];
    event.target.value='';
    if(!file)return;
    let data;
    try{
      if(file.size>131072)throw Error();
      const text=await file.text();
      if(JSON.parse(text)?.sourceDoc){
        message('図面専用ファイルには材料明細が入っていません。見積ファイル（.estimate.json）を選んでください。');return;
      }
      data=codec.unpack(text);
    }catch{message('見積ファイルを開けません。現在の入力はそのままです。');return;}
    if(!canReplace())return;
    if(office){
      if(!sync.allowReplace())return;
      sync.detach();
    }
    active=null;applyDraft(data);update();
    message('見積ファイルを開きました。'+(current?'':'入力途中の欄があります。'));
  };
  window.addEventListener('beforeunload',e=>{
    if(unsaved){e.preventDefault();e.returnValue=true;}
  });
  window.addEventListener('storage',e=>{
    if(!active||(e.key!==null&&e.key!==storageKey))return;
    try{
      if(shelf().items.some(item=>item.id===active.id&&item.doc===active.doc))return;
    }catch{ /* unavailable */ }
    unsaved=true;
    status('別の画面で下書きが変わりました。次の編集で別の下書きに保存します。',true);
  });
  function start(){
    for(const id of draftNames)$(id).autocomplete='off';
    const hash=location.hash;
    if(hash.startsWith('#head')){
      const back=/&back=(app|cad)\.([a-f0-9]{32})$/.exec(hash);
      if(back&&back[1]===site&&hash.startsWith('#head=')){
        try{
          const entry=shelf().items.find(item=>item.id===back[2]);
          if(!entry)throw Error();
          openLocal(entry);update(false);
          if(!current||'#head='+bom.cadKey(current.input)!==hash.slice(0,back.index)){
            status('CADを開いた後に下書きが変更されています。最新の入力を復元しました。',true);
          }else message('このブラウザに保存した見積もりの続きです。');
          return;
        }catch{
          status('元の下書きが見つかりません。図面の寸法だけを読み込みました。',true);
        }
      }else status('リンクから開きました。編集すると新しい下書きを保存します。');
      active=null;unsaved=false;
      restore(back?hash.slice(0,back.index):hash);
    }else{
      try{
        const list=shelf();
        if(list.selected)openLocal(list.items.find(item=>item.id===list.selected));
      }catch{status('下書きを読み込めません。作業後は「見積を保存」でファイルを残してください。',true);}
    }
    update(false);
  }
  function readInput(){
    const i=Object.fromEntries(fields.map(id=>[id,$(id).valueAsNumber]));
    return bom.normalized({...i,shaftThickness:shaft.valueAsNumber,edits});
  }
  function node(parent,tag,cls,label){
    const el=document.createElement(tag);
    if(cls)el.className=cls;
    if(label!==undefined)el.textContent=label;
    parent.append(el);return el;
  }
  function action(parent,label,handler,cls=''){
    const el=node(parent,'button',cls,label);el.type='button';el.onclick=handler;return el;
  }
  function override(id){return edits.find(e=>e[0]===id);}
  function replace(id,row){
    edits=edits.filter(e=>e[0]!==id);
    if(row)edits.push(row);
    edits.sort((a,b)=>a[0]-b[0]);
  }
  function fresh(){layout=null;update();}
  function customCount(){return edits.filter(e=>e[0]>=7).length;}
  function addPart(type,name=''){
    if(customCount()>=20)return;
    const id=7+customCount();
    const part=[id,name,1,type==='buy'||type==='kg'?'':NaN,type==='buy'?null:NaN,
      type==='buy'||type==='kg'?null:NaN,type==='buy'?NaN:null,type];
    replace(id,part);fresh();
    const target=$('part-'+id+'-'+(name?3:1));
    target.focus();target.scrollIntoView({block:'center'});
  }
  function removePart(id){
    const previous=override(id);
    if(id<7)replace(id,[id]);
    else{
      replace(id);
      edits=edits.map(r=>r[0]>id?[r[0]-1,...r.slice(1)]:r);
    }
    removed.push([id,previous]);fresh();
    $('undoTop').focus({preventScroll:true});
  }
  $('undoTop').onclick=$('undoPart').onclick=()=>{
    if(!removed.length)return;
    const [id,old]=removed.at(-1);
    if(id>=7&&customCount()>=20){message('先に追加部品を1行削除してください。');return;}
    removed.pop();
    if(id>=7)edits=edits.map(r=>r[0]>=id?[r[0]+1,...r.slice(1)]:r);
    replace(id,old);fresh();
    $('part-'+id+'-1').focus();
  };
  $('addPart').onclick=()=>addPart($('partType').value);
  $('addPipe').onclick=()=>addPart('pipe','共回り防止軸パイプ');
  function setPart(id,k,value){
    const change=(override(id)||[id,null,null,null,null,null,null]).slice();
    change[k]=value;
    replace(id,change.slice(1).every(v=>v===null)?null:change);
  }
  function makeRow(part){
    const [id,name,,,,,,kind]=part;
    const box=node($('rows'),'div','partRow');box.id='part-'+id;
    const left=node(box,'div','partName'),sizes=node(box,'div','partSizes');
    const buy=kind==='buy',flex=buy||kind==='kg';
    function field(parent,k,label,opts={}){
      const wrap=node(parent,'label',opts.className||'');
      node(wrap,'span','',label);
      const el=node(wrap,'input');el.id='part-'+id+'-'+k;
      el.setAttribute('aria-label',(id<7?name:'追加部品'+(id-6))+' '+label);
      if(opts.text){el.type='text';el.maxLength=opts.text;}
      else{
        el.type='number';el.min=opts.min??0.1;el.max=opts.max??10000;el.step=opts.step??0.1;
        el.inputMode=el.step==='1'?'numeric':'decimal';
      }
      el.autocomplete='off';el.required=!opts.optional;
      if(opts.hint)el.placeholder=opts.hint;
      el.addEventListener('input',()=>{
        if(opts.link)$(opts.link).value=el.value;
        else setPart(id,k,opts.text?el.value:el.valueAsNumber);
        update();
      });
      el.addEventListener('blur',()=>{if(!opts.text&&el.value&&!el.validity.badInput)el.value=String(el.valueAsNumber);});
      return el;
    }
    field(left,1,id<7?'部品名':choices[kind]+'・部品名',{text:20,hint:'部品名を入力'});
    const qty=node(left,'div','partQty');
    field(qty,2,'点数',{min:1,max:999,step:1});
    if(id<7){
      const reset=action(qty,'自動に戻す',()=>{replace(id);fresh();},'rowReset');
      reset.title='この行の手動訂正を解除。図面の寸法はそのままです。';
    }
    if(flex){
      field(sizes,3,'規格・寸法（任意）',{text:32,optional:true,className:'partSpec',hint:'例　M16 × 50'});
      if(!buy)field(sizes,4,'kg / 点',{min:0.001,step:0.001});
    }else if(kind==='pipe'){
      if(id===0){
        const dim=node(sizes,'div','fixedDia');
        node(dim,'span','','外径');node(dim,'b','','φ190.7');
      }else field(sizes,3,'外径',{max:3000});
      field(sizes,4,'肉厚',id===0?{link:'shaftThickness',min:1,max:90}:{max:5000});
      field(sizes,5,'素材長',id===0?{min:1}:{step:0.01});
    }else{
      const linked=id>=1&&id<=3;
      field(sizes,3,'板厚',linked?{link:inputNames[id],min:id===3?30:24,max:id===3?60:50,step:1}:{max:3000});
      field(sizes,4,kind==='ring'?'外径':'幅',{max:5000});
      field(sizes,5,kind==='ring'?'内径':'長さ',{step:0.01});
    }
    const rate=node(box,'div','partRate');
    field(rate,6,buy?'円 / 点':'円 / kg',{min:0,max:buy?10000000:10000,step:1});
    if(!buy)action(rate,'共通単価に戻す',()=>{setPart(id,6,null);update();},'useRate');
    const total=node(box,'div','partTotal');
    node(total,'span','partKg');node(total,'b','partYen');
    const del=action(total,'削除',()=>removePart(id),'partRemove');
    del.setAttribute('aria-label',name+'を削除');
    node(box,'div','partError').setAttribute('role','alert');
  }
  function renderEditor(i){
    const rows=bom.assemble(i);
    const shape=rows.map(r=>r[0]+r[7]).join(',');
    if(shape!==layout){
      $('rows').replaceChildren();rows.forEach(makeRow);layout=shape;
    }
    const sharedValid=fields.every(id=>$(id).validity.valid)&&shaft.validity.valid;
    let issue='';
    for(const part of rows){
      const id=part[0],box=$('part-'+id),change=override(id);
      for(let k=1;k<=6;k++){
        const el=$('part-'+id+'-'+k);
        if(!el)continue;
        if(document.activeElement!==el)el.value=Number.isNaN(part[k])?'':part[k];
        el.classList.toggle('custom',(id<7&&change?.[k]!=null)||(id===0&&k===4&&i.shaftThickness!==20));
      }
      const rate=box.querySelector('.useRate');
      if(rate)rate.hidden=change?.[6]==null;
      const reset=box.querySelector('.rowReset');
      if(reset)reset.hidden=!change;
      box.querySelector('.partRemove').setAttribute('aria-label',(part[1]||'追加部品')+'を削除');
      const error=box.querySelector('.partError');
      let row=null;
      try{
        row=bom.costRow(part);
        error.textContent='';
      }catch(e){
        error.textContent=sharedValid?e.message:'';
        if(!issue)issue=e.message;
      }
      box.querySelector('.partKg').textContent=row?.kg?kg(row.kg)+' kg':'—';
      box.querySelector('.partYen').textContent=row?yen(row.yen):'—';
    }
    $('undoTop').hidden=$('undoPart').hidden=!removed.length;
    $('addPipe').disabled=$('addPart').disabled=customCount()>=20;
    $('emptyRows').hidden=rows.length>0;
    show('partCount',rows.length+'行 / 1台');
    show('partStatus',!i.shaftIncluded?'主軸を明細から外しています。図面は参考形状です。':
      Number.isFinite(i.shaftThickness)&&shaft.validity.valid?'主軸の内径 φ'+number((1907-Math.round(i.shaftThickness*10)*2)/10)+' mm':'主軸の肉厚を確認してください。');
    for(const b of document.querySelectorAll('[data-wall]'))b.setAttribute('aria-pressed',String(Number(b.dataset.wall)===i.shaftThickness));
    if(!sharedValid)issue='';
    problem('partProblem',issue);
    return issue;
  }
  function clearEdits(){edits=[];removed=[];layout=null;}
  for(const b of document.querySelectorAll('[data-wall]'))b.onclick=()=>{
    shaft.value=b.dataset.wall;update();
  };
  shaft.addEventListener('input',update);
  $('toParts').onclick=()=>$('bom').scrollIntoView({block:'start'});
  $('toDrawing').onclick=()=>$('stage').scrollIntoView({block:'center'});
  function update(persist=true){
    ranges();
    const input=readInput();
    const issue=renderEditor(input);
    const {diameter,length,wingThickness,cutterThickness,quantity}=input;
    $('less').disabled=quantity<=1;
    $('more').disabled=quantity>=20;
    problem('geometryError');problem('priceError');
    for(const id of fields)$(id).setAttribute('aria-invalid',String(!$(id).validity.valid));
    const next=bom.cadKey(input);
    let geometryError=false;
    try{
      if(next!==key){
        model=globalThis.drawHeadEstimate(input);
        globalThis.CadPreview.setModel(model);key=next;
      }
      $('blank').hidden=true;
      show('size','φ'+number(diameter)+' × '+number(length));
      show('gap',model.spec.gap+' mm');
      if(issue)throw Error(issue);
      const quote=globalThis.priceHeadEstimate(input);
      const base=globalThis.priceHeadEstimate({...input,...standard,shaftThickness:20,edits:[]});
      const title='改良ヘッド φ'+diameter+' × '+length+'L　羽根'+wingThickness+'t・掘削'+cutterThickness+'t　主軸'+(input.shaftIncluded?input.shaftThickness+'t':'対象外');
      current={input,model,quote,title};
      $('title').value=title;
      show('mass',kg(quote.mass)+' kg');show('purchase',yen(quote.purchase));
      const delta=quote.totalWithTax-base.totalWithTax;
      show('difference',(delta>0?'＋':delta<0?'−':'')+yen(Math.abs(delta)));
      for(const id of ['materialCost','laborCost','taxAmount','totalWithTax'])show(id,yen(quote[id]));
      $('totalWithTax').classList.toggle('long',quote.totalWithTax>=10000000);
      $('mobileTotal').classList.toggle('long',quote.totalWithTax>=10000000);
      show('mobileTotal',yen(quote.totalWithTax));show('miscCost',yen(input.misc));
      show('unitHint',quantity+'台分の仕入額 '+yen(quote.materialPurchaseTotal)+'　×　掛け率 '+input.markup+'　＝　材料費 '+yen(quote.materialCost));
      show('ratesInfo','1台の工賃 '+yen(quote.unitLabor)+' × '+quantity+'台。諸経費を含む税抜合計は '+yen(quote.subtotal)+' です。');
      show('sumKg',kg(quote.mass)+' kg');show('sumYen',yen(quote.purchase));show('partsTotal',yen(quote.totalWithTax));
      if(isPublic)$('openCad').href='https://tannai-cad-prototype.vercel.app/#head='+next;
    }catch(error){
      current=null;$('title').value='';
      geometryError=dims.some(id=>!$(id).validity.valid)||key!==next;
      if(geometryError){
        key='';model=null;globalThis.CadPreview.setModel(null);
        $('blank').hidden=false;show('size','—');show('gap','—');
      }
      const top=geometryError||!$('quantity').validity.valid||!shaft.validity.valid;
      problem(top?'geometryError':'priceError',issue?'材料明細の入力を確認してください。':error.message);
      for(const id of ['mass','purchase','totalWithTax','mobileTotal','difference','materialCost','laborCost','miscCost','taxAmount','sumKg','sumYen'])show(id,'—');
      show('partsTotal','—');show('unitHint','');show('ratesInfo','');
      show('difference',top?'寸法・台数を確認':issue?'材料明細を確認':'単価・工賃を確認');
      $('openCad').removeAttribute('href');
    }
    if(persist&&!practice){
      if(office)sync.changed();
      else autosave();
    }
    if(isPublic&&current&&active&&!unsaved){
      const link=$('openCad');
      link.setAttribute('href',link.getAttribute('href')+'&back='+site+'.'+active.id);
    }
    $('print').disabled=!current;
    $('dxf').disabled=$('saveCad').disabled=practice||!current;
    $('openCad').hidden=!current||(!isPublic&&!office);
    if(office&&current)$('openCad').href='/office/cad';
    const tooLong=!practice&&current&&bom.encode(input).split('~')[1].length>1350;
    problem('shareError',tooLong?'明細が問い合わせの文字数上限を超えました。部品名や規格を短くするか、印刷・PDF保存をご利用ください。':'');
    $('inquire').disabled=practice||!current||!$('linkError').hidden||!!tooLong;
    // The isolated exercise needs intermediate edits, even before a new
    // material row has enough dimensions for a valid quote.
    if(practice)window.dispatchEvent(new CustomEvent('practice-edit',{detail:input}));
  }
  for(const id of fields)$(id).addEventListener('input',update);
  for(const id of dims.slice(0,2))$(id+'Range').addEventListener('input',e=>{$(id).value=e.target.value;update();});
  for(const [id,n] of [['less',-1],['more',1]])$(id).onclick=()=>{
    $('quantity').value=Math.max(1,Math.min(20,Math.round($('quantity').valueAsNumber||0)+n));update();
  };
  $('jump').onclick=()=>$('rates').scrollIntoView({block:'start',behavior:'smooth'});
  $('goTotals').onclick=()=>$('result').scrollIntoView({block:'center',behavior:'smooth'});
  $('reset').onclick=()=>{
    if(office){
      if(!sync.allowReplace())return;
      sync.detach();
    }else if(!practice&&!archive())return;
    clearEdits();shaft.value=shaft.defaultValue;
    if(!practice)clearHash();
    problem('linkError');
    for(const id of fields)$(id).value=$(id).defaultValue;
    for(const id of ['grid','dim','axis'])if($(id).getAttribute('aria-pressed')==='false')$(id).click();
    update(false);globalThis.CadPreview.fit();
  };
  function save(data,type,ext,filename=current.title){
    if(practice)return;
    const link=document.createElement('a'),url=URL.createObjectURL(new Blob([data],{type}));
    link.href=url;link.download=filename+ext;document.body.append(link);link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  }
  $('saveCad').onclick=()=>{
    if(!current)return;
    const {title,input,model}=current;
    const plan={version:1,title:'【見積参考図】'+title,commands:'自由作図',material:'SS400（試算用）',quantity:input.quantity,
      checked:false,unitPrice:null,rule:'',reason:'',sourceDoc:{format:'見積参考図',file:title,reference:true,
        scale:input.length+375<=159*15?15:20,entities:model.entities,
        warnings:['写真から再作図した参考図です。寸法変更の試算です。製作には使用できません。','手書きの訂正は未反映です。継手・刃先は概略で、編集後の寸法文字は自動更新されません。']}};
    save(JSON.stringify(plan),'application/json','.tannai.json');
    message('図面と台数のみのファイルです。材料明細や単価は「見積を保存」で保存してください。');
  };
  $('dxf').onclick=()=>{
    if(!current)return;
    try{save(globalThis.exportDXF(current.model.entities),'application/dxf','.dxf');}
    catch(error){message(error.message);}
  };
  function restore(hash){
    if(!hash.startsWith('#head'))return;
    try{
      let i;
      if(hash.startsWith('#head-v2='))i=bom.decode(hash);
      else{
        if(hash.length>128)throw Error();
        const fromCad=hash.startsWith('#head=');
        const prefix=fromCad?'#head=':headVersion;
        const values=hash.slice(prefix.length).split(',').map(Number);
        if((fromCad?![4,7].includes(values.length):values.length!==fields.length)||prefix+values.join(',')!==hash)throw Error();
        i=Object.fromEntries(fields.map((id,j)=>[id,fromCad&&j>=4?Number($(id).defaultValue):values[j]]));
        if(fromCad&&values.length===7){
          const [,length,,,wall,stock,include]=values;
          if(![0,1].includes(include))throw Error();
          i.shaftThickness=wall;
          i.edits=!include?[[0]]:stock===length-145?[]:[[0,null,null,null,null,stock,null]];
        }
        i=bom.normalized(i);
        globalThis.priceHeadEstimate(i);
        if(fromCad&&values.length===7&&bom.cadKey(i)!==values.join(','))throw Error();
      }
      clearEdits();edits=i.edits;
      shaft.value=i.shaftThickness;
      for(const id of fields)$(id).value=i[id];
      problem('linkError');
    }catch{
      problem('linkError','リンクの試算条件を読み込めませんでした。「初期値に戻す」を押してから条件を入力してください。');
    }
  }
  $('inquire').onclick=()=>{
    if(office||practice)return;
    update(false);
    if($('inquire').disabled)return;
    const hash=bom.encode(current.input);
    history.replaceState(history.state,'',hash);
    location.assign('https://tannai-kenki-iwate.co.jp/contact'+hash);
  };
  if(isPublic){
    $('openCad').addEventListener('click',()=>{if(!active&&current)update();});
    window.addEventListener('hashchange',()=>{if(canReplace())start();});
    window.addEventListener('pageshow',()=>update(false));
  }
  if(office){
    for(const id of draftNames)$(id).autocomplete='off';
    update(false);
    sync=globalThis.OfficeSync.mount({
      kind:'head',
      capture(){
        const doc=capture();
        const data=codec.unpack(doc);
        return {title:describe(data).slice(0,100),data:JSON.parse(doc)};
      },
      apply(item){
        applyDraft(codec.unpack(JSON.stringify(item.data)));
        update(false);
      },
    });
    $('openCad').onclick=async event=>{
      event.preventDefault();
      if(!current||sync.loading)return;
      // Open while the click still grants a new window. Send no price or contact data.
      const tab=window.open('about:blank','_blank');
      if(tab)tab.opener=null;
      const saved=await sync.flush();
      if(!saved||!current){
        tab?.close();message('見積をクラウドに保存してから開いてください。');return;
      }
      const url='/office/cad?estimate='+saved.id+'#head='+bom.cadKey(current.input);
      if(tab&&!tab.closed)tab.location.replace(url);
      else {
        // Standalone HTML has no Next router. Use this tab if the pop-up was blocked.
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.assign(url);
      }
    };
  }else if(practice){
    // No start(), OfficeSync, hash restoration or storage in this document.
    for(const id of draftNames)$(id).autocomplete='off';
    for(const id of ['draftHistory','openEstimate','estimateFile'])$(id).disabled=true;
    for(const id of ['saveEstimate','saveParts']){
      $(id).textContent='保存の練習';
      $(id).title='実際には保存しません';
    }
    status('練習用の作例です。変更は保存されません。');
    update(false);
  }else start();
})();

// Independent paper-space renderer. 1 SVG unit = 1 mm, irrespective of zoom or screen DPI.
(() => {
  'use strict';
  const $=id=>document.getElementById(id), app=globalThis.CadApp;
  const NS='http://www.w3.org/2000/svg',font='Arial, "Hiragino Sans", "Yu Gothic", "Noto Sans CJK JP", sans-serif';
  const host=document.createElement('div');host.id='paperOutput';document.body.append(host);
  const css=document.createElement('style');document.head.append(css);
  const ctx=document.createElement('canvas').getContext('2d');
  const rad=Math.PI/180;
  const dateNow=()=>{const d=new Date();return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,10);};
  const scales=[.1,.2,.5,1,1.5,2,2.5,3,4,5,7.5,10,12,15,20,25,30,40,50,60,75,100,125,150,200,250,300,500,1000,2000,5000,10000,100000,1000000,10000000];
  const ratio=d=>d>=1?'1/'+d:(1/d)+'／1';
  let settings,prepared=null;
  const element=(parent,kind,attrs={})=>{
    const n=document.createElementNS(NS,kind);
    for(const [k,v] of Object.entries(attrs))n.setAttribute(k,String(v));
    if(parent)parent.append(n);
    return n;
  };
  function width(label,h){
    ctx.font='100px '+font;
    return ctx.measureText(label).width*h/100;
  }
  function bounds(entities){
    let l=Infinity,r=-Infinity,b=Infinity,t=-Infinity;
    const add=(x,y)=>{l=Math.min(l,x);r=Math.max(r,x);b=Math.min(b,y);t=Math.max(t,y);};
    for(const e of entities){
      if(e.type==='image'||e.type==='mask'){add(e.x,e.y);add(e.x+e.w,e.y+e.h);}
      else if(e.type==='line'){add(e.x1,e.y1);add(e.x2,e.y2);}
      else if(e.type==='text'){
        const a=(e.angle||0)*rad,c=Math.abs(Math.cos(a)),s=Math.abs(Math.sin(a));
        const w=(e.textWidth||width(e.text,e.h))*.52,h=e.h*.62;
        add(e.x-c*w-s*h,e.y-c*h-s*w);add(e.x+c*w+s*h,e.y+c*h+s*w);
      }else if(e.type==='circle'){add(e.x-e.r,e.y-e.r);add(e.x+e.r,e.y+e.r);}
      else if(e.type==='arc'){
        const sweep=((e.end-e.start)%360+360)%360;
        for(const a of [e.start,e.end,0,90,180,270])if(a===e.end||((a-e.start)%360+360)%360<=sweep+1e-7)
          add(e.x+e.r*Math.cos(a*rad),e.y+e.r*Math.sin(a*rad));
      }
    }
    return {w:r-l,h:t-b,x:(l+r)/2,y:(b+t)/2};
  }
  function defaults(){
    const src=globalThis.CadSource?.current;
    const ref=app.model?.spec.shape==='head'||src?.reference;
    const image=src?.image;
    const portrait=image?image.w<image.h:src&&app.model?.entities.length&&bounds(app.model.entities).w<bounds(app.model.entities).h;
    const large=image&&Math.max(image.w,image.h)/(src?.scale||1)>298;
    return {paper:large?'A3':'A4',orient:portrait?'portrait':'landscape',frame:!image,scale:'auto',title:$('title').value.trim()||'無題',number:String(app.drawingNumber||'').slice(0,24),
      date:dateNow(),memo:'',ref,axis:true,dim:true,mode:'all'};
  }
  function render(s){
    if(!app.model?.entities.length)throw new Error('先に図面を作成してください。');
    const src=globalThis.CadSource?.current;
    const ref=app.model.spec.shape==='head'||src?.reference;
    const frame=s.frame!==false;
    const raw=s.paper==='A3'?[420,297]:[297,210], [w,h]=s.orient==='portrait'?raw.reverse():raw;
    const es=app.model.entities.filter(e=>(!src||globalThis.CadClassic.levelVisible(e))&&(s.axis||e.layer!=='AXIS')&&(s.dim||e.layer!=='DIM'));
    if(!es.length)throw new Error('印刷する図形がありません。表示項目をご確認ください。');
    const box=bounds(es), left=frame?14:0,top=frame?32:0,right=w-left,bottom=h-(frame?19:0);
    const minD=Math.max(box.w/(right-left),box.h/(bottom-top));
    const auto=scales.find(f=>f>=minD-1e-8&&f>=1)||Math.ceil(minD);
    const suggested=Number(src?.scale);
    const chosen=src&&suggested>0&&suggested>=minD-1e-7?suggested:auto;
    // PDF page boxes can be rounded by a fraction of a point. Preserve a requested
    // physical scale for a full-sheet underlay within 0.01% of the paper size.
    const tolerance=!frame&&src?.image?Math.max(1e-7,minD*.0001):1e-7;
    const d=s.scale==='auto'?(frame?chosen:(suggested>0&&Math.abs(minD-suggested)<=tolerance?suggested:Math.max(minD,0.00001))):Number(s.scale);
    if(!Number.isFinite(d)||d<=0||d+tolerance<minD)
      throw new Error('選んだ縮尺では枠に収まりません。自動（S='+ratio(auto)+'）か大きい用紙を選んでください。');
    const svg=element(null,'svg',{xmlns:NS,viewBox:'0 0 '+w+' '+h,width:w+'mm',height:h+'mm','font-family':font,fill:'none',stroke:'#111','stroke-width':.22,'stroke-linecap':'round','stroke-linejoin':'round'});
    const line=(x1,y1,x2,y2,wt=.2)=>element(svg,'line',{x1,y1,x2,y2,'stroke-width':wt});
    const rect=(x,y,w,h,wt=.26)=>element(svg,'rect',{x,y,width:w,height:h,'stroke-width':wt});
    function text(x,y,txt,size=3.4,angle=0,align='middle',limit=0,weight=400){
      const n=element(svg,'text',{transform:'translate('+x+' '+y+') rotate('+angle+')','font-size':size,'text-anchor':align,'dominant-baseline':'central',fill:'#111',stroke:'none','font-weight':weight});
      n.textContent=txt;
      if(limit&&width(txt,size)>limit){
        if(width(txt,size)>limit*1.46)throw new Error('表題欄の文字が長すぎます。図名、図番または注記を短くしてください。');
        n.setAttribute('textLength',String(limit));n.setAttribute('lengthAdjust','spacingAndGlyphs');
      }
    }
    element(svg,'rect',{x:0,y:0,width:w,height:h,fill:'white',stroke:'none'});
    if(frame){
    rect(9,9,w-18,h-18,.32);
    const headW=Math.min(w-92,148);
    rect(13,13,headW,15.5,.24);
    const stamp=s.date?s.date.replace(/^(\d+)-(\d+)-(\d+)$/,'$1年$2月$3日'):'日付未記入';
    text(16,16.8,'S='+ratio(d)+'　 '+stamp+(ref?'　見積参考図':$('checked').checked?'　製作図':'　確認図'),3.2,0,'start',headW-6);
    text(16,24.1,s.title.trim()||'無題',3.9,0,'start',headW-6,500);
    text(w-14,16.4,'有限会社丹内建機サービス',3.65,0,'end',64,500);
    text(w-14,23.4,(s.number.trim()?'図番 '+s.number.trim()+'　':'')+s.paper+'　単位 mm',3.0,0,'end',64);
    }
    const px=x=>(left+right)/2+(x-box.x)/d, py=y=>(top+bottom)/2-(y-box.y)/d;
    let small=false;
    for(const e of es){
      if(e.type==='image'||e.type==='mask'){
        const attrs={x:px(e.x),y:py(e.y+e.h),width:e.w/d,height:e.h/d,stroke:'none'};
        if(e.type==='image')element(svg,'image',{...attrs,href:e.url,preserveAspectRatio:'none',opacity:e.opacity??1});
        else element(svg,'rect',{...attrs,fill:'white'});
        continue;
      }
      if(e.type==='text'){
        const size=e.h/d;
        text(px(e.x),py(e.y),e.text,size,-(e.angle||0));
        if(e.textWidth>0){svg.lastChild.setAttribute('textLength',e.textWidth/d);svg.lastChild.setAttribute('lengthAdjust','spacingAndGlyphs');}
        if(size<2.15)small=true;
        continue;
      }
      const attr={'stroke-width':e.layer==='DIM'||e.layer==='NOTE'?.18:e.layer==='AXIS'?.15:ref?.23:.33};
      if(e.width>0)attr['stroke-width']=e.width;
      if(e.dashed)attr['stroke-dasharray']='3 1.5';
      if(e.layer==='AXIS')attr['stroke-dasharray']='5 1 .6 1';
      if(e.type==='line')element(svg,'line',{...attr,x1:px(e.x1),y1:py(e.y1),x2:px(e.x2),y2:py(e.y2)});
      if(e.type==='circle')element(svg,'circle',{...attr,cx:px(e.x),cy:py(e.y),r:e.r/d});
      if(e.type==='arc'){
        const at=a=>px(e.x+e.r*Math.cos(a*rad))+' '+py(e.y+e.r*Math.sin(a*rad));
        const big=((e.end-e.start)%360+360)%360>180?1:0;
        element(svg,'path',{...attr,d:'M '+at(e.start)+' A '+e.r/d+' '+e.r/d+' 0 '+big+' 0 '+at(e.end)});
      }
    }
    if(frame){
    const note=ref?'写真から再作図　寸法変更の試算・製作不可':
      $('checked').checked?'寸法確認済み':'確認用　製作前に寸法照合';
    text(14,h-14.1,note,2.8,0,'start',72);
    if(s.memo.trim())text((w+16)/2,h-14.1,s.memo.trim(),2.8,0,'middle',w-160);
    const base=w-64,y=h-13.7;
    line(base,y,base+50,y);line(base,y-1.3,base,y+1.3);line(base+50,y-1.3,base+50,y+1.3);
    text(base-2,y,'印刷確認 50 mm',2.5,0,'end');
    }
    return {svg,w,h,d,small};
  }
  globalThis.CadPaper={render,defaults,bounds};
})();
// Both the preview and the print job use the same self-contained SVG sheets.
// CSS supplies the physical size. Paper coordinates are independent of display zoom.
(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  const dialog=document.createElement('dialog');
  const practice=document.documentElement.hasAttribute('data-practice');
  const practicing=()=>practice||$('practiceDialog').open;
  dialog.id='headPrintDialog';
  dialog.setAttribute('aria-labelledby','headPrintName');
  dialog.innerHTML=`
    <header class="hpTitle">
      <h2 id="headPrintName">印刷プレビュー</h2>
      <button id="printZoom" type="button" aria-controls="headPrintPages" aria-pressed="false">拡大表示</button>
      <button id="printClose" type="button" aria-label="閉じる">×</button>
    </header>
    <div class="hpSettings">
      <label>印刷する内容<select id="printMode">
        <option value="both">図面と見積もり</option>
        <option value="drawing">図面のみ</option>
        <option value="estimate">見積もりのみ</option>
      </select></label>
      <label>用紙<select id="printPaper"><option value="A4">A4 横</option><option value="A3">A3 横</option></select></label>
      <label>図面の縮尺<select id="printScale">
        <option value="auto">自動</option><option value="10">1/10</option>
        <option value="12">1/12</option><option value="15">1/15</option>
        <option value="20">1/20</option><option value="25">1/25</option>
      </select></label>
      <span id="printMeta" aria-live="polite"></span>
    </div>
    <div id="headPrintPages" tabindex="0" aria-label="プレビュー。上下にスクロールできます"></div>
    <footer class="hpActions">
      <p id="printHint" role="status"></p>
      <button id="printNow" type="button">印刷・PDFに保存</button>
    </footer>`;
  document.body.append(dialog);
  if(practice){
    $('headPrintName').textContent='印刷プレビュー（練習用）';
    $('printNow').hidden=true;
  }
  const mode=$('printMode'),paper=$('printPaper'),scale=$('printScale'),pages=$('headPrintPages');
  const host=$('paperOutput'),pageStyle=document.createElement('style');
  document.head.append(pageStyle);
  const num=n=>n.toLocaleString('ja-JP',{maximumFractionDigits:3});
  const yen=n=>'¥'+num(n);
  const measure=document.createElement('canvas').getContext('2d');
  const family='"Hiragino Sans", "Yu Gothic", "Noto Sans CJK JP", sans-serif';

  // Keep the standard 7 rows on one page and allow up to 9 two-line
  // rows per sheet. Distribute rows to avoid an almost empty final sheet.
  function estimateSheets(order,w,h,day){
    const n=order.quote.rows.length;
    const count=Math.max(1,Math.ceil(n/9));
    return Array.from({length:count},(_,index)=>{
      const start=Math.ceil(index*n/count), end=Math.ceil((index+1)*n/count);
      return estimateSheet(order,w,h,day,start,end,index+1,count);
    });
  }

  function estimateSheet({input:i,quote:q,title},w,h,day,start,end,page,pageCount){
    const last=page===pageCount, rows=q.rows.slice(start,end);
    const ink='#162f3b',green='#006454',muted='#415967';
    const ns='http://www.w3.org/2000/svg';
    const svg=document.createElementNS(ns,'svg');
    for(const [k,v] of Object.entries({viewBox:'0 0 297 210',width:w+'mm',height:h+'mm',
      'font-family':family,role:'img','aria-label':'概算見積書・社内試算'}))svg.setAttribute(k,v);
    function el(name,props){
      const n=document.createElementNS(ns,name);
      for(const [key,v] of Object.entries(props))n.setAttribute(key,v);
      svg.append(n);return n;
    }
    function text(x,y,value,size=3.35,anchor='start',weight=400,color=ink,limit=0){
      const t=el('text',{x,y,fill:color,'font-size':size,'font-weight':weight,'text-anchor':anchor,'dominant-baseline':'central'});
      t.textContent=value;
      t.setAttribute('xml:space','preserve');
      if(limit){
        measure.font=weight+' 100px '+family;
        if(measure.measureText(String(value)).width*size/100>limit){
          t.setAttribute('textLength',limit);
          t.setAttribute('lengthAdjust','spacingAndGlyphs');
        }
      }
    }
    function cell(x,y,value,limit,weight=400){
      // Never parse part names or dimensions as markup. At 20 / 32
      // Japanese characters, two lines fit without reducing the type size.
      const size=3.12;
      measure.font=weight+' 100px '+family;
      const width=s=>measure.measureText(s).width*size/100;
      if(width(value)<=limit){
        text(x,y,value,size,'start',weight,ink,limit);
        return;
      }
      const chars=typeof Intl.Segmenter==='function'
        ? Array.from(new Intl.Segmenter('ja').segment(value),s=>s.segment)
        : Array.from(value);
      const half=width(value)/2;
      let at=1;
      while(at<chars.length-1 && width(chars.slice(0,at).join(''))<half)at++;
      text(x,y-1.77,chars.slice(0,at).join(''),size,'start',weight,ink,limit);
      text(x,y+1.77,chars.slice(at).join(''),size,'start',weight,ink,limit);
    }
    const line=(x,y,xx,yy,stroke='#a5b7bb',width=.2)=>el('line',{x1:x,y1:y,x2:xx,y2:yy,stroke,'stroke-width':width});
    const box=(x,y,width,height,fill,stroke='none')=>el('rect',{x,y,width,height,fill,stroke,'stroke-width':.25});
    box(0,0,297,210,'#fff');
    box(9,9,279,192,'#fff','#647a81');
    box(15,16,1.7,12,green);
    text(21,22,'概算見積書',7,'start',700);
    text(71,22,'社内試算用',3.65,'start',700,green);
    if(pageCount>1)text(148.5,22,'見積　'+page+' / '+pageCount,3.6,'middle',600,muted);
    text(282,18.5,'有限会社丹内建機サービス',4,'end',600);
    text(282,26,'試算日　'+day.replace(/-/g,'/'),3.25,'end',400,muted);
    line(15,33,282,33,green,.45);
    text(15,41,title,4.6,'start',700,ink,175);
    text(15,50,'羽根外径 φ'+num(i.diameter)+'　本体長さ '+num(i.length)+'　攪拌・共回り羽根厚 '+i.wingThickness+'　掘削羽根厚 '+i.cutterThickness+'　（mm）',3.5,'start',400,muted,170);
    text(15,59,'製作台数　'+i.quantity+' 台',3.8,'start',700);
    const shaft=i.shaftIncluded===false?'主軸は材料費の対象外':'主軸パイプ肉厚　'+num(i.shaftThickness??20)+' mm';
    text(65,59,shaft,3.8,'start',700,ink,120);
    if(last){
      text(196,42,'概算合計（税込）',3.6,'start',600,green);
      text(281,55,yen(q.totalWithTax),8,'end',700,green,85);
    }else{
      text(281,42,'材料明細　'+(start+1)+'〜'+end+'行目（全'+q.rows.length+'行）',4,'end',700,green);
      text(281,55,'見積内訳と合計は最終ページに記載',3.35,'end',400,muted);
    }
    line(15,67,282,67);
    text(15,75,'材料明細　／　1台分',4.1,'start',700);
    const [sx,cx,mx,px]=last?[55,117,143,175]:[90,216,246,279];
    const right=px+3;
    box(15,81,right-15,9,'#e5f1ee');
    for(const [x,label,a] of [[18,'部品名','start'],[sx,'寸法（mm）・仕様','start'],[cx,'点数','end'],[mx,'質量（kg）','end'],[px,'仕入額','end']])
      text(x,85.5,label,3.15,a,600,green);
    line(15,90,right,90,green);
    const step=Math.min(10,(last?72:81)/Math.max(rows.length,1));
    if(!rows.length)text(18,99,'材料の登録はありません。',3.45,'start',500,muted);
    rows.forEach((row,j)=>{
      const y=90+(j+.5)*step;
      cell(18,y,row.name,sx-21,500);
      cell(sx,y,row.spec,cx-sx-14);
      text(cx,y,row.count,3.25,'end',400,ink,12);
      text(mx,y,row.kg===0?'—':row.kg.toFixed(3),3.25,'end',400,ink,mx-cx-3);
      text(px,y,yen(row.yen),3.25,'end',500,ink,px-mx-3);
      line(15,y+step/2,right,y+step/2);
    });
    if(last){
      text(186,75,'見積内訳　／　'+i.quantity+'台分',4.1,'start',700);
      text(18,167,'1台あたり計',3.55,'start',700);
      text(mx,167,q.mass.toFixed(3),3.55,'end',700,ink,30);
      text(px,167,yen(q.purchase),3.55,'end',700,ink,29);
      line(15,172,178,172,green,.35);
      const item=(y,label,amount,strong=false)=>{
        text(188,y,label,3.6,'start',strong?700:500);
        text(280,y,yen(amount),3.7,'end',strong?700:500,ink,49);
      };
      line(186,81,282,81,green,.35);
      item(87,'材料費',q.materialCost,true);
      text(188,94,yen(q.purchase)+' × '+i.quantity+'台 × 掛け率 '+num(i.markup),3.05,'start',400,muted,90);
      line(186,100,282,100);
      item(106,'工賃',q.laborCost,true);
      text(188,113,i.workers+'人 × '+num(i.days)+'日 × '+yen(i.labor)+' × '+i.quantity+'台',3.05,'start',400,muted,90);
      line(186,119,282,119);
      item(125,'諸経費（一式）',i.misc);
      line(186,131,282,131);
      item(137,'税抜小計',q.subtotal,true);
      item(148,'消費税（10%）',q.taxAmount);
      line(186,155,282,155,green,.35);
      text(188,163.5,'税込合計',4,'start',700,green);
      text(280,163.5,yen(q.totalWithTax),5.2,'end',700,green,60);
      line(186,172,282,172,green,.35);
    }else{
      text(282,175,'次のページへ続く',3.15,'end',600,green);
    }
    text(15,180,'試算条件',3.35,'start',700,green);
    text(36,180,'鋼材 '+yen(i.price)+'/kg　密度 7.85 g/cm³　仕入額は部品ごとに1台分を表示。「—」は質量が未入力のため合計質量に含みません。',3.05,'start',400,ink,245);
    text(36,187,'部品の追加・削除は材料明細で確認してください。図面の形状には反映されません。諸経費は案件に1回加算し、消費税は1円未満を切り捨てます。',3.05,'start',400,ink,245);
    text(15,194,'参考試算です。正式な見積書の発行・発注・製作には使用できません。',3.3,'start',600);
    text(282,194,'金額単位　円',3.1,'end',400,muted);
    return svg;
  }

  function update(reset=true){
    const order=globalThis.HeadUI.current;
    const drawing=mode.value!=='estimate', estimate=mode.value!=='drawing';
    const [w,h]=paper.value==='A3'?[420,297]:[297,210];
    const stamp=new Date(), day=new Date(+stamp-stamp.getTimezoneOffset()*60000).toISOString().slice(0,10);
    const run=$('printNow'),hint=$('printHint'),meta=$('printMeta');
    run.disabled=true;scale.disabled=!drawing;meta.textContent='';
    hint.classList.remove('hpError');
    pages.replaceChildren();host.replaceChildren();
    pageStyle.textContent='@page{size:'+w+'mm '+h+'mm;margin:0}';
    try{
      if(!order?.quote||!order.model)throw Error('入力内容をご確認ください。寸法と試算条件を入力すると印刷できます。');
      const sheets=[];
      let result;
      if(drawing){
        result=globalThis.CadPaper.render({...globalThis.CadPaper.defaults(),paper:paper.value,orient:'landscape',scale:scale.value,title:order.title,date:day});
        sheets.push(['図面　S=1/'+result.d,result.svg]);
      }
      if(estimate){
        for(const svg of estimateSheets(order,w,h,day))sheets.push(['概算見積書　社内試算用',svg]);
      }
      for(const [index,[name,svg]] of sheets.entries()){
        const fig=document.createElement('figure'),label=document.createElement('figcaption');
        label.textContent=(index+1)+' / '+sheets.length+'　'+name;
        fig.append(label,svg);pages.append(fig);
        const copy=svg.cloneNode(true);copy.style.width=w+'mm';copy.style.height=h+'mm';host.append(copy);
      }
      meta.textContent=sheets.length+'ページ'+(result?'　S=1/'+result.d:'');
      hint.textContent=(result?.small?'図面の文字が小さめです。':'')+paper.value+'横、倍率100％、余白なし、ヘッダーとフッターなし。'+(drawing?'図面右下の50 mm線を実測してください。':'');
      run.disabled=practice;
      if(practice)hint.textContent='練習用のプレビューです。印刷やPDF保存はできません。';
    }catch(e){
      const error=document.createElement('p');error.className='hpProblem';
      error.textContent=e.message;pages.replaceChildren(error);
      host.textContent='印刷できません。'+e.message;
      hint.textContent='用紙・縮尺と入力内容を確認してください。';hint.classList.add('hpError');
    }
    if(reset)pages.scrollTo(0,0);
    return !run.disabled;
  }
  function show(){
    update();
    if(!dialog.open)dialog.showModal();
  }
  function print(){if(!practicing()&&update(false))window.print();}
  const zoom=$('printZoom');
  zoom.addEventListener('click',()=>{
    const position=(pages.scrollTop+pages.clientHeight/2)/pages.scrollHeight;
    const on=pages.classList.toggle('hpZoom');
    zoom.setAttribute('aria-pressed',String(on));zoom.textContent=on?'全体表示':'拡大表示';
    pages.scrollTo((pages.scrollWidth-pages.clientWidth)/2,position*pages.scrollHeight-pages.clientHeight/2);
  });
  for(const el of [paper,mode,scale])el.addEventListener('change',()=>update());
  $('print').addEventListener('click',show);
  $('printNow').addEventListener('click',print);
  $('printClose').addEventListener('click',()=>dialog.close());
  dialog.addEventListener('close',()=>{pages.replaceChildren();host.replaceChildren();pageStyle.textContent='';});
  window.addEventListener('keydown',event=>{
    if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='p'&&!event.altKey&&!event.isComposing){
      event.preventDefault();event.stopImmediatePropagation();
      if(!event.repeat&&!$('practiceDialog').open){if(dialog.open)print();else show();}
    }
  },true);
  window.addEventListener('beforeprint',()=>{if(!practicing())update(false);});
  window.addEventListener('afterprint',()=>{if(!dialog.open){pages.replaceChildren();host.replaceChildren();pageStyle.textContent='';}});
})();
