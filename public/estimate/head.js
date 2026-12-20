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
  return Math.round(personDays * price);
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
  return Math.round((Number(purchaseTotal) || 0) * rate);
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

  globalThis.priceHeadEstimate = function priceHeadEstimate(input) {
    validate(input);
    const { diameter, length, wingThickness, cutterThickness, quantity,
      price, markup, workers, days, labor, misc } = input;
    const shaftLength = length - 145;
    const wingSpan = (diameter - 190.7) / 2;
    const counterSpan = (diameter - 254) / 2;
    const cutterSpan = wingSpan;
    const dims = { diameter, length, wingThickness, cutterThickness,
      shaftLength, wingSpan, counterSpan, cutterSpan };

    // 1台分の素材取り寸法。穴・曲面の加工減、刃先や溶接材等の追加分は含めない。
    function row(name, spec, count, volume) {
      const kg = count * volume * kgPerMm3;
      return { name, spec, count, kg, yen: Math.round(kg * price) };
    }
    function plate(name, count, thickness, width, span) {
      const spec = thickness + 't × ' + width + ' × ' + span + 'L';
      // 長さの最小単位は0.05 mm。ちょうど0.5円の端数が浮動小数点で切り下がらないよう、
      // 質量の分子を整数で求め、単価を掛けた後に一度だけ割る。
      const numerator = count * thickness * width * Math.round(span * 20) * 785;
      const denominator = 20 * 100000000;
      return { name, spec, count, kg: numerator / denominator, yen: Math.round(numerator * price / denominator) };
    }
    const rows = [
      row('主軸', 'φ190.7 × 20t（仮定）× ' + shaftLength + 'L', 1, tube(190.7, 20, shaftLength)),
      plate('攪拌羽根', 2, wingThickness, 175, wingSpan),
      plate('共回り羽根', 4, wingThickness, 170, counterSpan),
      plate('掘削羽根', 2, cutterThickness, 190, cutterSpan),
      row('共回りボス', 'φ254 × 30t × 200L', 2, tube(254, 30, 200)),
      row('ドーナツプレート', '36t × φ260 × 内径φ190', 4, tube(260, (260 - 190) / 2, 36)),
      plate('固定板', 2, 19, 50, 180),
    ];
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
})();

// Estimate-only front elevation based on CadMac/assembly.js, in model mm.
// Reference silhouettes, projected edges, teeth and joints are schematic.
(() => {
  'use strict';
  function dimension(value,min,max,step,name){
    if(!Number.isInteger(value)||value<min||value>max||(value-min)%step)
      throw new RangeError(name+'は'+min+'〜'+max+' mm（'+step+' mm刻み）で指定してください。');
    return value;
  }
  globalThis.drawHeadEstimate = function drawHeadEstimate({
    diameter=1600,length=2000,wingThickness=36,cutterThickness=45
  }={}){
    dimension(diameter,1200,2000,10,'外径');
    dimension(length,1700,2400,5,'本体長');
    dimension(wingThickness,24,50,1,'攪拌・共回り羽根の板厚');
    dimension(cutterThickness,30,60,1,'掘削羽根の板厚');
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

    // This projection is not a cut list. Quantities and costing are handled
    // separately, never inferred from the drawn contours or the two-hole inset.
    return {entities,spec:{shape:'head',width:diameter,height:length,thickness:0,
        diameter,length,wingThickness,cutterThickness,gap,wingSpan,counterSpan,cutterSpan:wingSpan},
      summary:title+' 共回り防止付　羽根'+wingThickness+'t・掘削'+cutterThickness+'t（見積参考図）',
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
    if(!classic()&&state.zoom===1)fit();
  });
  get('fit').addEventListener('click',fit);
  get('in').addEventListener('click',()=>zoom(1.25));
  get('out').addEventListener('click',()=>zoom(.8));
  board.addEventListener('dblclick',()=>{if(!classic())fit();});
  board.addEventListener('wheel',ev=>{
    if (!state.model)return;
    ev.preventDefault();
    const delta=ev.deltaY*(ev.deltaMode===1?16:ev.deltaMode===2?state.h:1);
    zoom(Math.exp(-Math.max(-180,Math.min(180,delta))*(ev.ctrlKey?.008:.0024)),...relative(ev.clientX,ev.clientY));
    position(ev.clientX,ev.clientY);
  },{passive:false});
  board.style.touchAction='none';
  board.style.userSelect='none';
  board.style.cursor='crosshair';
  const pointers=new Map();
  let space=false, blockClick=false, panning=false;
  const idleCursor=()=>{board.style.cursor=space?'grab':'crosshair';};
  window.addEventListener('keydown',ev=>{
    if(!classic()||ev.code!=='Space'||ev.altKey||ev.metaKey||ev.ctrlKey)return;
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
  });
  const between=()=>{
    const [a,b]=pointers.values();
    return b?{x:(a.x+b.x)/2,y:(a.y+b.y)/2,d:Math.hypot(a.x-b.x,a.y-b.y)}:{...a,d:0};
  };
  board.addEventListener('pointerdown',ev=>{
    if(!state.model||ev.button>1||pointers.size>=2)return;
    if(!pointers.size)blockClick=false;
    const pan=!classic()||space||ev.button===1||pointers.size>0;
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
    if(classic()&&blockClick){ev.preventDefault();ev.stopImmediatePropagation();blockClick=false;}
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
    }
    position(ev.clientX,ev.clientY);
  });
  for (const type of ['pointerup','pointercancel','lostpointercapture']) board.addEventListener(type,ev=>{
    pointers.delete(ev.pointerId);
    if(!pointers.size){panning=false;idleCursor();}
  });
  board.addEventListener('pointerleave',()=>{if(!pointers.size)readout(0,0);});
  if(typeof ResizeObserver!=='undefined')new ResizeObserver(()=>measure(false)).observe(board);
  else window.addEventListener('resize',()=>measure(false));
  globalThis.CadPreview={draw,setModel,fit,point,scale,zoomBy:factor=>zoom(factor)};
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

// The estimate and drawing share one validated input snapshot. No storage or requests.
(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  const dims=['diameter','length','wingThickness','cutterThickness'];
  // v1: fixed order shared with the contact form. Both pages calculate the total locally.
  const headVersion='#head-v1=';
  const fields=[...dims,'quantity','price','markup','workers','days','labor','misc'];
  const standard=Object.fromEntries(dims.map(id=>[id,Number($(id).defaultValue)]));
  const isPublic=document.documentElement.hasAttribute('data-public');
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
  function renderRows(q){
    const rows=q.rows.map(item=>{
      const tr=document.createElement('tr');
      for(const part of [item.name,item.spec,item.count,kg(item.kg),yen(item.yen)]){
        const td=document.createElement('td');td.textContent=part;tr.append(td);
      }
      return tr;
    });
    $('rows').replaceChildren(...rows);
    show('sumKg',kg(q.mass));show('sumYen',yen(q.purchase));
  }
  function update(){
    ranges();
    const input=Object.fromEntries(fields.map(id=>[id,$(id).valueAsNumber]));
    const {diameter,length,wingThickness,cutterThickness,quantity}=input;
    $('less').disabled=quantity<=1;
    $('more').disabled=quantity>=20;
    problem('geometryError');problem('priceError');
    for(const id of fields)$(id).setAttribute('aria-invalid',String(!$(id).validity.valid));
    const next=dims.map(id=>input[id]).join(',');
    let geometryError=false;
    try{
      if(next!==key){
        model=globalThis.drawHeadEstimate(input);
        globalThis.CadPreview.setModel(model);key=next;
      }
      $('blank').hidden=true;
      show('size','φ'+number(diameter)+' × '+number(length));
      show('gap',model.spec.gap+' mm');
      const quote=globalThis.priceHeadEstimate(input);
      const base=globalThis.priceHeadEstimate({...input,...standard});
      const title='改良ヘッド φ'+diameter+' × '+length+'L　羽根'+wingThickness+'t・掘削'+cutterThickness+'t';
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
      renderRows(quote);
      if(isPublic)$('openCad').href='https://tannai-cad-prototype.vercel.app/#head='+next;
    }catch(error){
      current=null;$('title').value='';
      geometryError=dims.some(id=>!$(id).validity.valid)||key!==next;
      if(geometryError){
        key='';model=null;globalThis.CadPreview.setModel(null);
        $('blank').hidden=false;show('size','—');show('gap','—');
      }
      const top=geometryError||!$('quantity').validity.valid;
      problem(top?'geometryError':'priceError',error.message);
      for(const id of ['mass','purchase','totalWithTax','mobileTotal','difference','materialCost','laborCost','miscCost','taxAmount','sumKg','sumYen'])show(id,'—');
      $('rows').replaceChildren();show('unitHint','');show('ratesInfo','');
      show('difference',top?'寸法・台数を確認':'単価・工賃を確認');
      $('openCad').removeAttribute('href');
    }
    for(const id of ['print','dxf','saveCad'])$(id).disabled=!current;
    $('openCad').hidden=!current||!isPublic;
    $('inquire').disabled=!current||!$('linkError').hidden;
  }
  for(const id of fields)$(id).addEventListener('input',update);
  for(const id of dims.slice(0,2))$(id+'Range').addEventListener('input',e=>{$(id).value=e.target.value;update();});
  for(const [id,n] of [['less',-1],['more',1]])$(id).onclick=()=>{
    $('quantity').value=Math.max(1,Math.min(20,Math.round($('quantity').valueAsNumber||0)+n));update();
  };
  $('jump').onclick=()=>$('rates').scrollIntoView({block:'start',behavior:'smooth'});
  $('goTotals').onclick=()=>$('result').scrollIntoView({block:'center',behavior:'smooth'});
  $('reset').onclick=()=>{
    problem('linkError');
    for(const id of fields)$(id).value=$(id).defaultValue;
    for(const id of ['grid','dim','axis'])if($(id).getAttribute('aria-pressed')==='false')$(id).click();
    update();globalThis.CadPreview.fit();
  };
  function save(data,type,ext){
    const link=document.createElement('a'),url=URL.createObjectURL(new Blob([data],{type}));
    link.href=url;link.download=current.title+ext;document.body.append(link);link.click();link.remove();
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
    message('図形と台数を保存しました。独立版CADの「開く」で読み込めます。');
  };
  $('dxf').onclick=()=>{
    if(!current)return;
    try{save(globalThis.exportDXF(current.model.entities),'application/dxf','.dxf');}
    catch(error){message(error.message);}
  };
  function restore(){
    const hash=location.hash;
    if(!hash.startsWith('#head'))return;
    try{
      if(hash.length>128)throw new Error();
      // Legacy CAD links include only the four dimensions.
      const keys=hash.startsWith('#head=')?dims:fields;
      const prefix=keys===dims?'#head=':headVersion;
      const values=hash.slice(prefix.length).split(',').map(Number);
      if(values.length!==keys.length||prefix+values.join(',')!==hash)throw new Error();
      const input=Object.fromEntries(keys.map((id,i)=>[id,values[i]]));
      if(keys===dims)globalThis.drawHeadEstimate(input);
      else globalThis.priceHeadEstimate(input);
      for(const id of keys)$(id).value=input[id];
      problem('linkError');
    }catch{
      problem('linkError','リンクの試算条件を読み込めませんでした。「初期値に戻す」を押してから条件を入力してください。');
    }
  }
  $('inquire').onclick=()=>{
    update();
    if($('inquire').disabled)return;
    const hash=headVersion+fields.map(id=>current.input[id]).join(',');
    // Preserve these settings when returning with the browser's Back button.
    history.replaceState(history.state,'',hash);
    location.assign('https://tannai-kenki-iwate.co.jp/contact'+hash);
  };
  if(isPublic){
    restore();
    window.addEventListener('hashchange',()=>{restore();update();});
    window.addEventListener('pageshow',update);
  }
  update();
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
// Both the preview and the print job use the same two self-contained SVG sheets.
// CSS supplies the physical size. Paper coordinates are independent of display zoom.
(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  const dialog=document.createElement('dialog');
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
  const mode=$('printMode'),paper=$('printPaper'),scale=$('printScale'),pages=$('headPrintPages');
  const host=$('paperOutput'),pageStyle=document.createElement('style');
  document.head.append(pageStyle);
  const num=n=>n.toLocaleString('ja-JP',{maximumFractionDigits:3});
  const yen=n=>'¥'+num(n);
  const measure=document.createElement('canvas').getContext('2d');
  const family='"Hiragino Sans", "Yu Gothic", "Noto Sans CJK JP", sans-serif';

  function estimateSheet({input:i,quote:q,title},w,h,day){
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
      if(limit){
        measure.font=weight+' 100px '+family;
        if(measure.measureText(String(value)).width*size/100>limit){
          t.setAttribute('textLength',limit);
          t.setAttribute('lengthAdjust','spacingAndGlyphs');
        }
      }
    }
    const line=(x,y,xx,yy,stroke='#a5b7bb',width=.2)=>el('line',{x1:x,y1:y,x2:xx,y2:yy,stroke,'stroke-width':width});
    const box=(x,y,width,height,fill,stroke='none')=>el('rect',{x,y,width,height,fill,stroke,'stroke-width':.25});
    box(0,0,297,210,'#fff');
    box(9,9,279,192,'#fff','#647a81');
    box(15,16,1.7,12,green);
    text(21,22,'概算見積書',7,'start',700);
    text(71,22,'社内試算用',3.65,'start',700,green);
    text(282,18.5,'有限会社丹内建機サービス',4,'end',600);
    text(282,26,'試算日　'+day.replace(/-/g,'/'),3.25,'end',400,muted);
    line(15,33,282,33,green,.45);
    text(15,41,title,4.6,'start',700,ink,175);
    text(15,50,'羽根外径 φ'+num(i.diameter)+'　本体長さ '+num(i.length)+'　攪拌・共回り羽根厚 '+i.wingThickness+'　掘削羽根厚 '+i.cutterThickness+'　（mm）',3.5,'start',400,muted,170);
    text(15,59,'製作台数　'+i.quantity+' 台',3.8,'start',700);
    text(196,42,'概算合計（税込）',3.6,'start',600,green);
    text(281,55,yen(q.totalWithTax),8,'end',700,green,85);
    line(15,67,282,67);
    text(15,75,'材料明細　／　1台分',4.1,'start',700);
    text(186,75,'見積内訳　／　'+i.quantity+'台分',4.1,'start',700);
    box(15,81,163,9,'#e5f1ee');
    for(const [x,label,a] of [[18,'部品名','start'],[55,'素材寸法（mm）','start'],[117,'点数','end'],[143,'質量（kg）','end'],[175,'仕入額','end']])
      text(x,85.5,label,3.15,a,600,green);
    line(15,90,178,90,green);
    q.rows.forEach((row,j)=>{
      const y=95+j*10;
      text(18,y,row.name,3.35,'start',500,ink,35);
      text(55,y,row.spec,3.25,'start',400,ink,52);
      text(117,y,row.count,3.3,'end');
      text(143,y,row.kg.toFixed(3),3.35,'end');
      text(175,y,yen(row.yen),3.35,'end',500,ink,30);
      line(15,y+5,178,y+5);
    });
    text(18,166,'1台あたり計',3.55,'start',700);
    text(143,166,q.mass.toFixed(3),3.55,'end',700);
    text(175,166,yen(q.purchase),3.55,'end',700,ink,30);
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
    text(15,179,'試算条件',3.35,'start',700,green);
    text(36,179,'鋼材 '+yen(i.price)+'/kg　密度 7.85 g/cm³　主軸肉厚は20 mmと仮定。各部品の仕入額は丸め前の質量から計算し、円単位で四捨五入。',3.05,'start',400,ink,245);
    text(36,186,'穴や曲面の加工減、刃先、上部継手、ボルト、溶接材、端材は含みません。諸経費は案件に1回加算し、消費税は1円未満を切り捨てます。',3.05,'start',400,ink,245);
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
      if(estimate)sheets.push(['概算見積書　社内試算用',estimateSheet(order,w,h,day)]);
      for(const [index,[name,svg]] of sheets.entries()){
        const fig=document.createElement('figure'),label=document.createElement('figcaption');
        label.textContent=(index+1)+' / '+sheets.length+'　'+name;
        fig.append(label,svg);pages.append(fig);
        const copy=svg.cloneNode(true);copy.style.width=w+'mm';copy.style.height=h+'mm';host.append(copy);
      }
      meta.textContent=sheets.length+'ページ'+(result?'　S=1/'+result.d:'');
      hint.textContent=(result?.small?'図面の文字が小さめです。':'')+paper.value+'横、倍率100％、余白なし、ヘッダーとフッターなし。'+(drawing?'図面右下の50 mm線を実測してください。':'');
      run.disabled=false;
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
  function print(){if(update(false))window.print();}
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
      if(!event.repeat){if(dialog.open)print();else show();}
    }
  },true);
  window.addEventListener('beforeprint',()=>update(false));
  window.addEventListener('afterprint',()=>{if(!dialog.open){pages.replaceChildren();host.replaceChildren();pageStyle.textContent='';}});
})();
