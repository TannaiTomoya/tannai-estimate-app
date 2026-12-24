(function (root) {
  "use strict";
  const keys = "name last first honor zip addr addr2 addr3 company dept joint joint2".split(" ");
  const clean = x => String(x ?? "").trim();
  const norm = x => clean(x).normalize("NFKC").toLowerCase().replace(/[\s・:_.\-／/［］\[\](){}【】「」]/gu, "");
  const warn = (obj,warnings) => Object.defineProperty(obj,"warnings",{value:warnings,enumerable:false});
  const fail = message => { throw new Error(message); };

  function decode(bytes, encoding) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (!b.length) fail("ファイルが空です。");
    if (b.length > 32*1024*1024) fail("32 MB を超える住所録は分割してください。");
    const begins = (...p) => p.every((v,i)=>b[i]===v);
    if (begins(0xff,0xfe,0,0) || begins(0,0,0xfe,0xff)) fail("UTF-32 は読み込めません。UTF-8 の CSV で保存してください。");
    if (begins(0x50,0x4b,3,4)||begins(0xd0,0xcf,0x11,0xe0)||begins(0x4c,0,0,0)||begins(37,80,68,70)||begins(0x89,80,78,71))
      fail("住所録を CSV またはタブ区切りのテキストに書き出してください。");
    const bom = begins(0xef,0xbb,0xbf) ? "utf-8" : begins(0xff,0xfe) ? "utf-16le" : begins(0xfe,0xff) ? "utf-16be" : "";
    const alias = {auto:"auto",utf8:"utf-8",shiftjis:"shift_jis",sjis:"shift_jis",cp932:"shift_jis",windows31j:"shift_jis",
      utf16:bom==="utf-16be"?bom:"utf-16le",utf16le:"utf-16le",utf16be:"utf-16be"};
    let codec = alias[norm(encoding)];
    if (typeof codec!=="string") fail("未対応の文字コードです。");
    if (codec==="auto" && bom) codec=bom;
    if (bom && bom!==codec) fail("ファイルの文字コードと一致しません。「自動」を選んでください。");
    const decodeAs = c => new TextDecoder(c,{fatal:true}).decode(b);
    let text;
    try {
      if (codec==="auto") {
        try { text=decodeAs("utf-8"); codec="utf-8"; }
        catch { text=decodeAs("shift_jis"); codec="shift_jis"; }
      } else text=decodeAs(codec);
    } catch { fail("文字コードを判別できません。文字コードの指定を確認し、CSV またはタブ区切りで書き出してください。"); }
    if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text)) fail("バイナリ形式または未対応の文字コードです。CSV またはタブ区切りで書き出してください。");
    if (!text.trim()) fail("ファイルに文字がありません。");
    return {text:text.replace(/\r\n?/g,"\n"),encoding:codec};
  }

  function detect(text) {
    // Tabs are uncommon inside unquoted CSV fields, but unquoted commas often occur in TSV.
    let quoted=false,comma=0,tab=0;
    for(let i=0;i<text.length;i++){
      const c=text[i];
      if(c==='"') {
        if (quoted && text[i+1]==='"') i++;
        else quoted=!quoted;
      } else if (!quoted) {
        if(c==="\t") tab++;
        if(c===",") comma++;
        if(c==="\n" && (tab||comma)) break;
      }
    }
    return tab ? "\t" : comma ? "," : "";
  }

  function read(bytes,encoding="auto",delimiter="auto") {
    let {text,encoding:codec}=decode(bytes,encoding);
    const preamble=/^sep=([,\t])\n/i.exec(text);
    if (preamble) text=text.slice(preamble[0].length);
    if (delimiter==="auto") delimiter=preamble?.[1]||detect(text);
    if (delimiter==="tab" || delimiter==="tsv" || delimiter==="\\t") delimiter="\t";
    if (delimiter==="comma" || delimiter==="csv") delimiter=",";
    if (delimiter!=="," && delimiter!=="\t") fail("区切りを判別できません。カンマまたはタブ区切りの住所録を選んでください。");
    const rows=[],warnings=[];
    let row=[],field="",quoted=false,closed=false,line=1,cells=0;
    const malformed=() => fail(line+" 行目の引用符が正しくありません。区切り文字も確認してください。");
    for(let i=0;i<=text.length;i++){
      const c=i===text.length ? "\n" : text[i];
      if (quoted) {
        if (i===text.length) fail("閉じていない引用符があります。"+line+" 行目までの内容を確認してください。");
        if(c==='"') {
          if(text[i+1]==='"') {field+='"'; i++;}
          else {quoted=false;closed=true;}
        } else {field+=c; if(c==="\n") line++;}
      } else if (c===delimiter || c==="\n") {
        if (++cells>2000000 || row.length>=2048 || rows.length>=100001) fail("住所録が大きすぎます。ファイルを分割してください。");
        row.push(field);field="";closed=false;
        if (c==="\n") {
          if(row.some(value=>value.trim()!=="")) rows.push(row);
          row=[];line++;
        }
      } else if(closed) {
        if (c!==" " && c!=="\t") malformed();
      } else if(c==='"') {
        if(field.trim()) malformed();
        field="";quoted=true;
      } else field+=c;
      if (field.length>262144) fail("長すぎる項目があります。区切り文字とファイル形式を確認してください。");
    }
    if (!rows.length) fail("住所録に読み込める行がありません。");
    if (!rows.some(r=>r.length>1)) fail("指定された区切り文字が見つかりません。CSV またはタブ区切りのファイルを選んでください。");
    const irregular=rows.filter(r=>r.length!==rows[0].length).length;
    if(irregular) warnings.push("先頭行と列数が異なる行が "+irregular+" 件あります。列のずれを確認してください。");
    if(text.includes("\ufffd")) warnings.push("文字化けの可能性があります。元の住所録を確認してください。");
    return warn({rows,encoding:codec,delimiter},warnings);
  }

  const labels={
    name:/^(?:氏名|姓名|名前|お名前|おなまえ|フルネーム|名称|宛名|宛先氏名|送付先名|個人名|顧客名|相手氏名|宛名氏名|宛名名前|担当者名?|name|fullname|displayname)1?$/,
    last:/^(?:(?:名前|氏名|姓名|宛名)?(?:姓|氏|苗字|名字|姓氏)|姓氏名|姓名前|familyname|lastname|surname)$/,
    first:/^(?:(?:名前|氏名|姓名|宛名)?名|名氏名|名名前|firstname|givenname)$/,
    honor:/^(?:敬称1?|敬称氏名|敬称個人|敬称名前|(?:宛名|名前|個人|氏名|主宛名|本人|氏名1)敬称|honorific|honor|suffix)$/,
    company:/^(?:会社名?|勤務先(?:名|会社名)?|会社団体名|法人名|団体名|組織名|事業所名|company(?:name)?|organization(?:name)?)$/,
    dept:/^(?:(?:会社|勤務先|所属)?(?:部署|部課|部門|所属|所属部署|部署役職)名?1?|dept|department)$/,
    joint:/^(?:(?:連名|家族|連名者)1?(?:氏名|名前|名)?1?|氏名2|宛名2|joint1?)$/,
    joint2:/^(?:(?:連名|家族|連名者)2(?:氏名|名前|名)?|(?:連名|家族)(?:氏名|名前|名)2|氏名3|宛名3|joint2)$/
  };
  const home=/自宅用?|個人宅?|住宅|home/;
  const work=/勤務先|勤め先|勤先|職場|会社|事業所|法人|business|office|work/;
  function location(s){
    const scope=home.test(s)?"home":work.test(s)?"work":"plain";
    s=s.replace(home,"").replace(work,"").replace(/^(?:宛名|送付先|発送先|宛先|連絡先|お届け先|お届先|現)/,"");
    let part="";
    if(/^(?:住所)?(?:郵便番号|郵便番[号號]|郵番|郵便|郵便no|〒|zip(?:code)?|postalcode)(?:7桁)?$/.test(s)) part="zip";
    else if(/^(?:住所|所在地|住所地|宛所|address|street)1?$/.test(s)) part="base";
    else if(/^(?:住所|所在地|住所地|address)2$/.test(s)) part="second";
    else if(/^(?:住所|所在地|住所地|address)3$/.test(s)) part="third";
    else if(/^(?:住所[123]?)?(?:都道府県|県|都道府県名|prefecture|state)$/.test(s)) part="pref";
    else if(/^(?:住所[123]?)?(?:市区町村|市区郡|市町村|市郡区|市区町村名|市区町村番地|市区町村以下|市区郡町村|city)$/.test(s)) part="city";
    else if(/^(?:住所[123]?)?(?:町域|町名|町名番地|町域番地|町村番地|番地|番地以降|番地以下|丁目番地|地番|streetaddress)$/.test(s)) part="street";
    else if(/^(?:住所[123]?)?(?:建物(?:名|名等|名部屋番号)?|マンション(?:名|名等|ビル名)?|アパート名|ビル名|ビルマンション名|方書き?|部屋番号|building|apartment)$/.test(s)) part="building";
    return {scope,part};
  }

  function guess(headers) {
    const warnings=[],m=Object.fromEntries(keys.map(k=>[k,-1]));
    const fields=headers.map((h,i)=>{
      const s=norm(h).replace(/漢字|全角|半角/g,"");
      return {s,i,...location(s)};
    });
    const groups=["plain","home","work"].map(scope=>{
      const cols=fields.filter(f=>f.scope===scope && f.part);
      return {scope,cols,hasAddr:cols.some(f=>f.part!=="zip"),hasZip:cols.some(f=>f.part==="zip")};
    });
    const choices=groups.filter(g=>g.hasAddr);
    const main=choices[0]||groups.find(g=>g.hasZip)||groups[0];
    if (choices.length>1) warnings.push("住所が複数あります。"+({plain:"共通",home:"自宅",work:"勤務先"})[main.scope]+"の住所を選びました。郵便番号と送付先を確認してください。");
    const assign=(key,list)=>{
      if(list.length) m[key]=list[0].i;
      if(list.length>1) warnings.push("「"+clean(headers[list[0].i])+"」に似た列が複数あります。割り当てを確認してください。");
    };
    for (const [key,pattern] of Object.entries(labels)) {
      if ((key==="company"||key==="dept") && (main.scope==="home" || (main.scope==="plain" && groups[2].hasAddr))) continue;
      assign(key,fields.filter(f=>pattern.test(f.s)));
    }
    if(m.last!==-1 && m.first===-1 && m.name!==-1 && /^(?:名前|お名前)$/.test(fields[m.name].s)) { m.first=m.name; m.name=-1; }
    if(main.hasZip) assign("zip",main.cols.filter(f=>f.part==="zip"));
    else if (choices.length<=1 && main.scope!=="plain" && groups[0].hasZip) assign("zip",groups[0].cols.filter(f=>f.part==="zip"));
    else if(groups.some(g=>g.hasZip)) warnings.push("住所に対応する郵便番号の列を確認してください。");
    const order=["pref","city","base","street","second","third","building"];
    const parts=main.cols.filter(c=>c.part!=="zip").sort((a,b)=>order.indexOf(a.part)-order.indexOf(b.part));
    if(parts.length>3 || new Set(parts.map(c=>c.part)).size<parts.length) warnings.push("住所の列が多いか重複しています。3 列以内にまとめて、建物名などの漏れを確認してください。");
    parts.slice(0,3).forEach((c,i)=>{m[["addr","addr2","addr3"][i]]=c.i;});
    if(m.name<0 && m.last<0 && m.first<0 && m.company<0) warnings.push("氏名または会社名の列を選んでください。");
    if(!main.hasAddr) warnings.push("住所の列を選んでください。");
    return warn(m,warnings);
  }

  function convert(rows,mapping,start=1) {
    const records=[];
    const idx=k=>Number.isInteger(Number(mapping[k])) && mapping[k]!=null && mapping[k]!=="" && Number(mapping[k])>=0 ? Number(mapping[k]) : -1;
    const parts=["addr","addr2","addr3"].map(k=> start>0 && rows.length ? location(norm(rows[0][idx(k)])).part : "");
    const split=parts.some(p=>p==="pref" || p==="city");
    const warnings=[];
    let blank=0;
    for(let i=start;i<rows.length;i++) {
      const row=rows[i];
      if (!row.some(v=>clean(v))) continue;
      const get=k=>clean(row[idx(k)]);
      const company=get("company"),dept=get("dept");
      const name=get("name") || [get("last"),get("first")].filter(Boolean).join("　");
      let honor=get("honor");
      if(idx("honor")<0) honor=name ? (/(?:様|御中|先生|さま|殿)$/.test(name)?"":"様") : (company && !/御中$/.test(dept||company)?"御中":"");
      if (/^(?:なし|無し|不要|無|敬称なし)$/.test(norm(honor))) honor="";
      const zip=get("zip").replace(/^(?:'([0-9]{3}-?[0-9]{4})|="([0-9]{3}-?[0-9]{4})")$/,"$1$2");
      const lines=[get("addr"),get("addr2"),get("addr3")];
      let addr=lines[0],addr2=lines.slice(1).filter(Boolean).join("　");
      if(split){
        addr=lines.filter((_,j)=>!["building","second","third"].includes(parts[j])).join("");
        addr2=lines.filter((_,j)=>["building","second","third"].includes(parts[j])).filter(Boolean).join("　");
      }
      const record={name,honor,zip,addr,addr2,company,dept,joint:get("joint"),joint2:get("joint2")};
      if (!Object.values(record).some(Boolean)) blank++;
      records.push(record);
    }
    if(blank) warnings.push("選択した列にデータがない行が "+blank+" 件あります。");
    return warn(records,warnings);
  }

  function exportCSV(records) {
    const fields={name:"氏名",honor:"敬称",zip:"郵便番号",addr:"住所1",addr2:"住所2",company:"会社名",dept:"部署名",joint:"連名1",joint2:"連名2"};
    const quote = value => {
      let s=String(value??"");
      if (/^[\s\u200B-\u200F\uFEFF]*[=+@-]|^[\t\r\n]/u.test(s.normalize("NFKC"))) s="'"+s;
      return '"'+s.replaceAll('"','""')+'"';
    };
    const line=cells=>cells.map(quote).join(",");
    return "\ufeff"+[line(Object.values(fields)),...records.map(r=>line(Object.keys(fields).map(k=>r[k])))].join("\r\n")+"\r\n";
  }

  root.BookCSV=Object.freeze({read,guess,convert,exportCSV});
})(typeof window==="undefined" ? globalThis : window);

;
/* Offline structural carving only. Verify the returned slice with the browser's
   image decoder before preview, since these checks don't decode image pixels. */
(() => {
  'use strict';
  const MAX_SIZE = 64 * 1024 * 1024, MAX_IMAGES = 48;
  const validSize = (w, h) => w > 0 && h > 0 && w <= 16384 && h <= 16384 && w*h <= 40000000;
  const crcTable = Uint32Array.from({length: 256}, (_, c) => {
    for (let n = 0; n < 8; n++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    return c >>> 0;
  });
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  const depths = {0:[1,2,4,8,16], 2:[8,16], 3:[1,2,4,8], 4:[8,16], 6:[8,16]};
  function findPictures(bytes) {
    if (!(bytes instanceof ArrayBuffer || bytes instanceof Uint8Array)) throw new TypeError('バイナリデータを指定してください。');
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const u16 = i => view.getUint16(i), u32 = i => view.getUint32(i);
    const results = [];
    // A malformed container can have nested, overlapping candidates. Keep
    // aggregate scan work linear, even if every candidate fails at the end.
    let budget = b.length * 4 + 65536;

    function png(start, end) {
      if (start + 57 > end || !signature.every((v, i) => b[start+i] === v)) return;
      let p = start+8, width, height, type, depth, palette = 0;
      let hasData = false, dataDone = false, hasAlpha = false;
      let zHead = 0, dataSize = 0;
      while (p+12 <= end) {
        const len = u32(p), i = p+8, next = i+len+4;
        if (next > end || (budget -= len+12) < 0) return;
        const chunk = String.fromCharCode(b[p+4], b[p+5], b[p+6], b[p+7]);
        if (!/^[a-zA-Z]{2}[A-Z][a-zA-Z]$/.test(chunk) || (!width && chunk !== 'IHDR')) return;
        let crc = 0xffffffff;
        for (let j = p+4; j < next-4; j++) crc = (crc >>> 8) ^ crcTable[(crc ^ b[j]) & 255];
        if ((~crc >>> 0) !== u32(next-4)) return;
        if (hasData && chunk !== 'IDAT') dataDone = true;
        switch (chunk) {
          case 'IHDR':
            if (width || len !== 13) return;
            width = u32(i); height = u32(i+4);
            depth = b[i+8]; type = b[i+9];
            if (!validSize(width,height) || !depths[type]?.includes(depth) ||
                b[i+10] || b[i+11] || b[i+12] > 1) return;
            break;
          case 'PLTE':
            if (hasData || palette || hasAlpha || !len || len % 3 || len > 768 ||
                type === 0 || type === 4 || (type === 3 && len/3 > 2**depth)) return;
            palette = len/3;
            break;
          case 'tRNS':
            if (hasData || hasAlpha || !len ||
                !(type === 3 ? len <= palette : type === 0 ? len === 2 : type === 2 && len === 6)) return;
            hasAlpha = true;
            break;
          case 'IDAT':
            if (dataDone || (type === 3 && !palette)) return;
            hasData = true;
            // A zlib header can span two consecutive IDAT chunks.
            for (let k = 0; k < len && dataSize+k < 2; k++) zHead = zHead*256 + b[i+k];
            dataSize += len;
            break;
          case 'IEND':
            if (len || dataSize < 8 || (zHead & 0x0f00) !== 0x0800 ||
                (zHead & 0x8020) || zHead % 31) return;
            return {offset:start, length:next-start, mime:'image/png', width, height};
          default:
            if (!(b[p+4] & 32)) return; // Unknown critical chunk.
        }
        p = next;
      }
    }

    function jpeg(start, end) {
      let p = start+2, width, height, progressive, interval = 0, qMask = 0, hMask = 0;
      const frame = new Map(), dc = new Set();
      while (p+1 < end && budget > 0) {
        if (b[p++] !== 0xff) return;
        while (p < end && b[p] === 0xff && budget > 0) { p++; budget--; }
        if (p >= end || (budget -= 4) < 0) return;
        const marker = b[p++];
        if (marker === 0xd9) {
          if (!frame.size || dc.size !== frame.size) return;
          return {offset:start, length:p-start, mime:'image/jpeg', width, height};
        }
        if (p+2 > end) return;
        const len = u16(p), next = p+len;
        if (len < 2 || next > end) return;
        p += 2;
        if ((marker >= 0xe0 && marker <= 0xef) || marker === 0xfe) {
          p = next; // Skip APP and comment payloads, even if they contain marker bytes.
          continue;
        }
        if ((budget -= len-2) < 0) return;
        if (marker === 0xdb) { // DQT
          if (p === next) return;
          while (p < next) {
            const tag = b[p++], step = (tag >> 4)+1;
            if (step > 2 || (tag & 15) > 3 || p+64*step > next) return;
            for (let n = 0; n < 64; n++, p += step) if (!(step === 1 ? b[p] : u16(p))) return;
            qMask |= 1 << (tag & 15);
          }
        } else if (marker === 0xc4) { // DHT
          if (p === next) return;
          while (p < next) {
            if (p+17 > next) return;
            const tag = b[p++];
            if (tag & 0xec) return;
            let count = 0, free = 1;
            for (let k = 0; k < 16; k++) {
              free = free*2 - b[p];
              if (free <= 0) return;
              count += b[p++];
            }
            if (!count || count > 256 || p + count > next) return;
            p += count;
            hMask |= 1 << tag;
          }
        } else if (marker === 0xdd) { // DRI
          if (len !== 4) return;
          interval = u16(p);
        } else if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
          if (frame.size || len < 11 || b[p] !== 8) return;
          height = u16(p+1); width = u16(p+3);
          progressive = marker === 0xc2;
          const n = b[p+5];
          if (!validSize(width,height) || n < 1 || n > 4 || len !== 8+n*3) return;
          for (p += 6; p < next; p += 3) {
            const id = b[p], x = b[p+1] >> 4, y = b[p+1] & 15, q = b[p+2];
            if (frame.has(id) || x < 1 || x > 4 || y < 1 || y > 4 || q > 3) return;
            frame.set(id,q);
          }
        } else if (marker === 0xda) { // SOS
          if (!frame.size || len < 8) return;
          const n = b[p++], lo = b[next-3], hi = b[next-2];
          const ah = b[next-1] >> 4, al = b[next-1] & 15;
          if (!n || n > frame.size || len !== 6+n*2) return;
          if (progressive) {
            if (hi > 63 || hi < lo || (!lo && hi) || (lo && n !== 1) ||
                ah > 13 || al > 13 || (ah && ah !== al+1)) return;
          } else if (lo || hi !== 63 || ah || al) return;
          const ids = new Set();
          for (let j = 0; j < n; j++) {
            const id = b[p++], tables = b[p++], d = tables >> 4, a = tables & 15;
            if (ids.has(id) || !frame.has(id) || !(qMask & (1 << frame.get(id))) || d > 3 || a > 3) return;
            ids.add(id);
            if (!lo && !ah) {
              if (dc.has(id) || !(hMask & (1 << d))) return;
              dc.add(id);
            }
            if (!dc.has(id) || (hi && !(hMask & (1 << (16+a))))) return;
          }
          // Entropy bytes can include escaped FF 00 and restart markers.
          p = next;
          let restart = 0, data = false;
          while (p < end && budget > 0) {
            budget--;
            if (b[p++] !== 0xff) { data = true; continue; }
            const markerStart = p-1;
            while (p < end && b[p] === 0xff && budget > 0) { p++; budget--; }
            if (p >= end) return;
            if (!b[p]) { data = true; p++; continue; }
            if (!data) return;
            if (b[p] >= 0xd0 && b[p] <= 0xd7) {
              if (!interval || b[p++] !== 0xd0 + (restart++ % 8)) return;
              data = false;
              continue;
            }
            p = markerStart;
            break;
          }
          continue;
        } else return; // No arithmetic coding, lossless JPEG, or reserved markers.
        p = next;
      }
    }

    for (let i = 0; i+7 < b.length && budget > 0 && results.length < MAX_IMAGES; i++) {
      let item;
      if (b[i] === 0xff && b[i+1] === 0xd8 && b[i+2] === 0xff)
        item = jpeg(i, Math.min(i+MAX_SIZE, b.length));
      else if (b[i] === 137 && b[i+1] === 80)
        item = png(i, Math.min(i+MAX_SIZE, b.length));
      if (item) { results.push(item); i += item.length-1; }
    }
    return results;
  }
  window.findPictures = findPictures;
})();

;
/* Uncompressed Windows BMP, or a packed BITMAPINFOHEADER DIB with no file header.
   Header and palette bounds only. Verify the Blob using an image decoder. */
(() => {
  'use strict';
  const maxBytes = 64*1024*1024;
  const depths = [1,4,8,16,24,32];
  const headers = [40,52,56,108,124];
  window.findBitmaps = function (bytes) {
    if (!(bytes instanceof ArrayBuffer || bytes instanceof Uint8Array)) throw new TypeError('バイナリデータを指定してください。');
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const u16 = p => v.getUint16(p,true), u32 = p => v.getUint32(p,true), s32 = p => v.getInt32(p,true);
    const results = [], mime = 'image/bmp';
    let remaining = 128*1024*1024;
    for (let i=0; i+40 <= b.length && results.length < 32; i++) {
      const file = b[i] === 66 && b[i+1] === 77;
      if (!file && (b[i] !== 40 || (i >= 14 && b[i-14] === 66 && b[i-13] === 77))) continue;
      const p = i + (file ? 14 : 0);
      if (p+40 > b.length) continue;
      const size = u32(p);
      if ((file ? !headers.includes(size) || u32(i+6) !== 0 : size !== 40) || p+size > b.length || u16(p+12) !== 1) continue;
      const width = s32(p+4), height = Math.abs(s32(p+8)), bits = u16(p+14), comp = u32(p+16);
      if (width <= 0 || !height || width > 16384 || height > 16384 || width*height > 40000000 ||
          !depths.includes(bits) || (comp !== 0 && !(comp === 3 && (bits === 16 || bits === 32)))) continue;
      const pixels = Math.ceil(width*bits/32)*4*height;
      if (pixels > maxBytes || (u32(p+20) && u32(p+20) !== pixels)) continue;
      if (!file && (Math.abs(s32(p+24)) > 1000000 || Math.abs(s32(p+28)) > 1000000)) continue;
      const colors = u32(p+32) || (bits <= 8 ? 2**bits : 0);
      if (colors > Math.min(256,2**bits) || u32(p+36) > colors) continue;
      const table = p+size+(comp === 3 && size === 40 ? 12 : 0);
      const minData = table+colors*4;
      const start = file ? i+u32(i+10) : minData;
      const length = file ? u32(i+2) : start-i+pixels;
      if (start < minData || start+pixels > i+length || length > maxBytes || length > remaining || i+length > b.length) continue;
      if (comp === 3) {
        let mask = 0, good = true;
        for (let k=0;k<3;k++) {
          const m = u32(p+40+k*4), run = m/((m & -m) >>> 0);
          if (!m || m >= 2**bits || (mask & m) || (run & (run+1))) { good = false; break; }
          mask |= m;
        }
        if (!good) continue;
      }
      if (!file && colors) {
        let good = true;
        for (let j=table+3;j<minData;j+=4) if (b[j]) { good=false; break; }
        if (!good) continue;
      }
      const parts = [];
      if (!file) {
        const head = new DataView(new ArrayBuffer(14));
        head.setUint16(0,0x4d42,true);
        head.setUint32(2,14+length,true);
        head.setUint32(10,14+start-i,true);
        parts.push(head);
      }
      parts.push(b.subarray(i,i+length));
      results.push({offset:i,length,mime,width,height,blob:new Blob(parts,{type:mime})});
      remaining -= length;
      i += length-1;
    }
    return results;
  };
})();

;
// Display-only recovery. RTF fields, embedded objects, links and commands are never executed.
(function(root){
  "use strict";
  const LIMIT=8*1024*1024, MAX_TEXT=1024*1024, MAX_CANDIDATES=150, MAX_LENGTH=2000;
  const asBytes=v=>v instanceof Uint8Array?v:new Uint8Array(v);
  const lf=s=>s.replace(/\r\n?/g,"\n");
  const controls=/[\x00-\x08\x0b\x0e-\x1f\x7f-\x9f]/;
  const problem=(message,encoding="")=>({text:"",encoding,complete:false,warnings:[message]});
  const stop=msg=>{throw new Error(msg);};
  const isLead=x=>(x>=0x81&&x<=0x9f)||(x>=0xe0&&x<=0xfc);
  const isTrail=x=>x>=0x40&&x<=0xfc&&x!==0x7f;
  const isLetter=x=>(x>=65&&x<=90)||(x>=97&&x<=122);
  const digit=x=>x>=48&&x<=57;
  const rtfAt=(b,i)=>b[i]===123&&b[i+1]===92&&b[i+2]===114&&b[i+3]===116&&b[i+4]===102&&digit(b[i+5]);
  const codepage=cp=>({932:"shift_jis",65001:"utf-8",1252:"windows-1252",936:"gbk",950:"big5",949:"euc-kr",1251:"windows-1251"})[cp]||"";
  const destinations=new Set(("fonttbl colortbl stylesheet listtable listoverridetable filetbl info revtbl rsidtbl latentstyles colorschememapping "+
    "themedata docvar datastore private generator xmlnstbl protectedusertbl header headerl headerr headerf footer footerl footerr footerf "+
    "footnote ftnsep ftnsepc annotation comment pict shppict nonshppict object objdata objclass objname objtime objalias fldinst datafield "+
    "listtext pntext xe tc bkmkstart bkmkend title subject author keywords doccomm operator creatim revtim printim buptim "+
    "shp shpinst shprslt sp sv sn").split(" "));
  const symbols={par:"\n",line:"\n",softline:"\n",page:"\n",column:"\n",row:"\n",cell:"\t",tab:"\t",emdash:"—",endash:"–",
    lquote:"‘",rquote:"’",ldblquote:"“",rdblquote:"”",enspace:" ",emspace:" ",qmspace:" ",bullet:"•"};
  const badRTF="RTF の構造が不完全です。宛名職人などで開き、テキストで保存し直してください。";

  function parseRTF(b,start,embedded=false){
    const n=b.length,stack=[],fonts=new Map(),decoders=new Map(),used=new Set(),warnings=new Set();
    let s={skip:false,hidden:false,deleted:false,fontTable:false,font:-1,local:"",uc:1,star:false,variant:false,upr:0,dbch:false,box:false};
    let doc="shift_jis",defaultFont=-1,i=start,skipBytes=0,out="",count=0;
    const bytes=new Uint8Array(Math.min(n,MAX_TEXT*2+16));
    let p=0,active="";
    const visible=()=>!s.skip&&!s.hidden&&!s.deleted;
    const codec=()=>s.local||fonts.get(s.font>=0?s.font:defaultFont)||doc;
    function append(t){
      if(out.length+t.length>MAX_TEXT) stop("本文が長すぎます。分割して読み込んでください。");
      out+=t;
    }
    function flush(){
      if(!p) return;
      if(!active || active==="unknown") stop("RTF に未対応の文字コードが含まれています。");
      if(!decoders.has(active)) decoders.set(active,new TextDecoder(active,{fatal:true,ignoreBOM:true}));
      try{
        const decoded=decoders.get(active).decode(bytes.subarray(0,p));
        if(/[^\x00-\x7f]/.test(decoded)) used.add(active);
        append(decoded);
      } catch(e) {
        if(e instanceof TypeError) stop("RTF の文字を正しく読み取れません。文字コードを確認してください。");
        throw e;
      }
      p=0;
    }
    function push(v){
      if(skipBytes){skipBytes--;return;}
      if(!visible())return;
      if(!p)active=codec();
      if(p>=bytes.length)stop("本文が長すぎます。分割して読み込んでください。");
      bytes[p++]=v;
    }
    function emit(t){
      if(skipBytes){skipBytes--;return;}
      if(visible()){flush();append(t);}
    }
    function hex(x){return digit(x)?x-48:x>=65&&x<=70?x-55:x>=97&&x<=102?x-87:-1;}
    while(i<n){
      const c=b[i++];
      if(c===123||c===125){
        flush();skipBytes=0;
        if(c===123){
          if(stack.length>=128||++count>300000)stop("RTF の入れ子や項目数が多すぎます。");
          const variant=s.upr===2;
          if(s.upr) s.upr++;
          stack.push(s);
          s={...s,skip:s.skip||s.upr===2,star:false,upr:0,variant};
        }else{
          if(!stack.length)stop(badRTF);
          s=stack.pop();
          if(!stack.length)break;
        }
        continue;
      }
      if(c===13||c===10)continue;
      if(c!==92){
        if(c===0)stop(badRTF);
        // A raw CP932 trail byte can itself be a backslash or brace.
        if(isLead(c)&&codec()==="shift_jis"&&i<n&&isTrail(b[i])){push(c);push(b[i++]);}
        else push(c);
        continue;
      }
      if(i>=n)stop(badRTF);
      const next=b[i++];
      if(next===39){
        const h=hex(b[i++]),l=hex(b[i++]);
        if(h<0||l<0)stop(badRTF);
        push((h<<4)|l);continue;
      }
      if(!isLetter(next)){
        if(next===92||next===123||next===125)push(next);
        else if(next===42)s.star=true;
        else if(next===126)emit("\u00a0");
        else if(next===95)emit("‑");
        else if(next===13||next===10){if(next===13&&b[i]===10)i++;emit("\n");}
        else if(skipBytes)skipBytes--;
        continue;
      }
      if(++count>300000) stop("RTF の制御語が多すぎます。");
      const begin=i-1;
      while(i<n&&isLetter(b[i]))i++;
      if(i-begin>48)stop(badRTF);
      const key=String.fromCharCode(...b.subarray(begin,i)).toLowerCase();
      let sign=1,arg=null;
      if(b[i]===45&&digit(b[i+1])){i++;sign=-1;}
      if(digit(b[i])){
        arg=0;
        while(i<n&&digit(b[i])){arg=arg*10+b[i++]-48;if(arg>2147483647)stop(badRTF);}
        arg*=sign;
      }
      if(b[i]===32)i++;
      if(key==="bin"){
        if(arg===null||arg<0||i+arg>n)stop(badRTF);
        i+=arg;
        if(skipBytes)skipBytes--;
        continue;
      }
      if(skipBytes && key!=="u"){skipBytes--;continue;}
      flush();
      const starred=s.star;s.star=false;
      const shapeText=key==="shptxt" && s.box;
      if(key==="shp"||key==="shpinst")s.box=true;
      if(shapeText){s.skip=false;s.box=false;}
      else if((starred&&!(key==="ud"&&s.variant))||destinations.has(key))s.skip=true;
      if(key==="fonttbl")s.fontTable=true;
      if(key==="upr")s.upr=1;
      if(key==="f" || (key==="af"&&s.dbch)){s.font=arg;s.local="";}
      if(key==="dbch"||key==="loch"||key==="hich")s.dbch=key==="dbch";
      if(key==="fcharset"&&s.fontTable&&s.font>=0){
        const cp={128:932,129:949,134:936,136:950,204:1251}[arg];
        if(cp)fonts.set(s.font,codepage(cp));
      }
      if(key==="cpg"){
        const cp=codepage(arg)||"unknown";
        if(s.fontTable && s.font>=0)fonts.set(s.font,cp);
        else s.local=cp;
      }
      if(s.skip)continue;
      if(key==="ansicpg")doc=codepage(arg)||"unknown";
      else if(key==="deff")defaultFont=arg;
      else if(key==="v"||key==="webhidden")s.hidden=arg!==0;
      else if(key==="deleted")s.deleted=arg!==0;
      else if(key==="plain"){s.hidden=false;s.deleted=false;s.font=-1;s.local="";}
      else if(key==="uc"){
        if(arg===null||arg<0||arg>256)stop(badRTF);
        s.uc=arg;
      }else if(key==="u"){
        if(arg===null||arg < -32768||arg>65535)stop(badRTF);
        if(visible()){append(String.fromCharCode(arg&65535));used.add("Unicode");}
        skipBytes=s.uc;
      }else if(Object.hasOwn(symbols,key)&&visible())append(symbols[key]);
    }
    if(stack.length||b[i-1]!==125)stop(badRTF);
    if(!embedded){
      for(let j=i;j<n;j++){
        if(![0,9,10,13,32].includes(b[j])){warnings.add("RTF の末尾に本文以外のデータがあります。内容を確認してください。");break;}
      }
    }
    const text=lf(out).replace(/\n$/,"");
    if(controls.test(text)||/[\ud800-\udfff]/u.test(text)||text.includes("\ufffd"))stop("RTF の本文に判読できない文字があります。");
    const encoding="RTF ("+(used.size?[...used].join(" / "):doc)+")";
    if(!text.trim())return problem("RTF に読み取れる本文がありません。画像や図形は対象外です。",encoding);
    return {text,encoding,complete:warnings.size===0,warnings:[...warnings]};
  }

  function readMessages(input,filename=""){
    const b=asBytes(input);
    if(!b.length)return problem("空のファイルです。");
    if(b.length>LIMIT)return problem("8 MB を超えるため本文を読み込めません。ファイルを分割してください。");
    const starts=(...a)=>a.every((v,i)=>b[i]===v);
    const utf8=starts(239,187,191);
    let lead=utf8?3:0;
    while(lead<b.length&&[9,10,13,32].includes(b[lead]))lead++;
    if(rtfAt(b,lead)){
      try{return parseRTF(b,lead);}catch(e){return problem(e.message||badRTF,"RTF");}
    }
    if(/\.rtf$/i.test(filename))return problem(badRTF,"RTF");
    if(starts(255,254,0,0)||starts(0,0,254,255))return problem("UTF-32 には対応していません。");
    if(starts(0x4d,0x5a,0x90,0)||starts(0x50,0x4b,3,4)||starts(0x4c,0,0,0)||starts(0xd0,0xcf,0x11,0xe0)||starts(37,80,68,70,45)||starts(137,80,78,71)||starts(255,216,255))
      return problem("テキストまたは RTF ではありません。");
    let encoding=utf8?"utf-8":starts(255,254)?"utf-16le":starts(254,255)?"utf-16be":"";
    const decode=codec=>new TextDecoder(codec,{fatal:true}).decode(b);
    let text="";
    try{
      if(encoding)text=decode(encoding);
      else {
        // Unmarked UTF-16 is accepted only with a consistent byte pattern and meaningful text.
        if(b.length%2===0 && b.length>=4){
          const n=Math.min(2048,b.length);
          let zeroEven=0,zeroOdd=0,hiraganaLE=0,hiraganaBE=0;
          for(let i=0;i<n;i+=2){
            if(!b[i])zeroEven++;if(!b[i+1])zeroOdd++;
            if(b[i+1]===0x30&&b[i]>=0x41&&b[i]<=0xfa)hiraganaLE++;
            if(b[i]===0x30&&b[i+1]>=0x41&&b[i+1]<=0xfa)hiraganaBE++;
          }
          if(zeroOdd!==zeroEven||hiraganaLE!==hiraganaBE){
            const little=zeroOdd===zeroEven?hiraganaLE>hiraganaBE:zeroOdd>zeroEven;
            const candidate=little?"utf-16le":"utf-16be";
            const zeros=little?zeroOdd:zeroEven,kana=little?hiraganaLE:hiraganaBE;
            if(zeros>=2||kana>=3){
              try{
                const value=decode(candidate);
                if(!controls.test(value)&&!/[\ue000-\uf8ff\ufffd]/.test(value)&&
                   (/[ぁ-ヿ一-鿿]/.test(value)||zeros>=n/4) &&
                   value.replace(/[\u0020-\u007e\t\r\n\u3000-\u30ff\u3400-\u9fff\uf900-\ufaff\uff01-\uff9f]/g,"").length<=value.length*0.1){
                  encoding=candidate;text=value;
                }
              }catch{}
            }
          }
          // A short all-kanji salutation often has no NUL bytes, even in UTF-16.
          if(!encoding && !zeroEven && !zeroOdd && b.subarray(0,n).some(v=>v>127)){
            for(const candidate of ["utf-16le","utf-16be"]){
              try{
                const sample=new TextDecoder(candidate,{fatal:true}).decode(b.subarray(0,n));
                let jp=0,known=0;
                for(let j=0;j<sample.length;j++){
                  const c=sample.charCodeAt(j);
                  if((c>=0x3041&&c<=0x30ff)||(c>=0x4e00&&c<=0x9fff))jp++;
                  if(common[c])known++;
                }
                if(jp*3>=sample.length*2 && (known>=3 || greetings.test(sample)) &&
                   !/[^\u0020-\u007e\t\r\n\u3000-\u30ff\u3400-\u9fff\uf900-\ufaff\uff01-\uff9f]/.test(sample)){
                  const value=decode(candidate);
                  if(!controls.test(value)){encoding=candidate;text=value;break;}
                }
              }catch{}
            }
          }
        }
        if(!encoding){
          try{text=decode("utf-8");encoding="utf-8";}
          catch{text=decode("shift_jis");encoding="shift_jis";}
        }
      }
    }catch{return problem("文字コードを判別できません。Shift_JIS または UTF-8 のテキストで保存してください。",encoding);}
    text=lf(text).replace(/\x00$/,"").replace(/\x1a$/,"").replace(/\f/g,"\n");
    if(!text.trim())return problem("本文がありません。",encoding);
    if(text.length>MAX_TEXT)return problem("本文が長すぎます。分割して読み込んでください。",encoding);
    if(controls.test(text)||text.includes("\ufffd"))return problem("本文にバイナリデータや判読できない文字があります。",encoding);
    return {text,encoding,complete:true,warnings:[]};
  }

  // Heuristic recovery for unknown formats. Keep source positions in bytes. No record reconstruction.
  const greetings=/謹賀|明けま|あけま|おめでとう|年賀|賀正|新年|新春|元旦|元日|時下|拝啓|敬具|拝復|前略|草々|残暑|暑中|寒中|お見舞|喪中|欠礼|年末|新居|転居|引越|引っ越|結婚|誕生|出産|祝賀|お慶び|お喜び|旧年|本年|昨年|今年|令和|平成|昭和|多幸|ご健康|健勝|ご挨拶|ご案内|ご報告|お世話|ご無沙汰|お祈り|お知らせ|御礼|お礼|感謝|謹んで|クリスマス|お祝い|お過ごし|よろしく|宜しく|ありがとう|申し上げ|お願い|ございます|はがき|葉書/;
  const common=new Uint8Array(65536);
  for(const c of "新年明元旦賀正謹見舞暑寒中残祝寿御挨拶挙式多幸健勝祈春夏秋冬願皆様家族友父母人旅先私共昨今旧月日東京大阪神奈川京都山田太郎花子佐藤木鈴高橋横浜市区町村県道都住所会社名氏郵便番号後主大変世話申上転居引越報告誕生結婚案内招待状手紙風景拝啓敬具前略草々一二三四五六七八九十百千万令和平昭成例本文見本試験確認文章")common[c.charCodeAt(0)]=1;
  let sjisLookup;
  function messageCandidates(input){
    const src=asBytes(input),data=src.subarray(0,LIMIT),n=data.length;
    const ranked=new Map();
    let minScore=-1;
    function offer(offset,text,encoding,score){
      text=lf(text).trim().slice(0,MAX_LENGTH).replace(/[\ud800-\udbff]$/,"");
      if(!text||score<minScore)return;
      const key=text.replace(/[\s　]+/g," ");
      const prev=ranked.get(key);
      if(prev&&(prev.score>score||(prev.score===score&&prev.offset<=offset)))return;
      ranked.set(key,{offset,text,encoding,score});
      if(ranked.size>MAX_CANDIDATES*2){
        const best=[...ranked.entries()].sort((a,b)=>b[1].score-a[1].score||a[1].offset-b[1].offset).slice(0,MAX_CANDIDATES);
        ranked.clear();
        best.forEach(([k,v])=>ranked.set(k,v));
        minScore=best[best.length-1][1].score;
      }
    }

    let rtfBudget=LIMIT;
    for(let i=0;i+5<n&&rtfBudget>0;i++){
      if(!rtfAt(data,i))continue;
      const block=data.subarray(i,Math.min(n,i+rtfBudget,i+1024*1024));
      rtfBudget-=Math.max(65536,block.length);
      try{
        const r=parseRTF(block,0,true);
        if(r.text)offer(i,r.text,r.encoding,1000);
      }catch{}
    }
    const lookup=sjisLookup||(sjisLookup=new Uint16Array(65536)),sjis=new TextDecoder("shift_jis");
    const pair=new Uint8Array(2);
    function scan(encoding,start){
      const wide=encoding==="utf-16le"||encoding==="utf-16be",little=encoding==="utf-16le",utf8=encoding==="utf-8";
      const chars=[];
      let offset=0,hira=0,kata=0,kanji=0,likely=0,half=0,lines=0;
      function flush(){
        const ja=hira+kata+kanji+half;
        if(ja>=2&&(likely>=2||hira>=2||kata>=3||(hira&&kata)||(half>=6&&half===chars.length))){
          const text=String.fromCodePoint(...chars).trim(),greeting=greetings.test(text);
          const edge=offset===start || (wide ? data[offset-1]===0&&data[offset-2]===0 :
            data[offset-1]===0||data[offset-1]===10||data[offset-1]===13);
          const regular=hira+kata+likely;
          const plausible=(greeting && (regular>=2||ja>=3)) ||
            (regular>=3 && regular*3>=ja && ja*3>=chars.length && half<=regular && (edge||regular>=4)) ||
            (regular>=2 && edge && ja<=5 && regular===chars.length && half===0) ||
            (half>=6 && edge && half===chars.length && (offset===start||half>=10));
          if(plausible){
            const score=(greeting?280:0)+(edge?6:0)+Math.min(regular,60)+Math.min(hira*2,36)+
              (lines&&regular>=5?16:0)+(/[。、！？]/.test(text)?12:0)+(utf8?3:0)-Math.min(half,15);
            offer(offset,text,encoding,score);
          }
        }
        chars.length=0;hira=kata=kanji=likely=half=lines=0;
      }
      for(let i=start;i<n;){
        const at=i;
        let c=data[i++];
        if(wide){
          if(i===n) break;
          c=little?c|(data[i++]<<8):(c<<8)|data[i++];
          if(c>=0xd800&&c<=0xdbff&&i+1<n){
            const low=little?data[i]|(data[i+1]<<8):(data[i]<<8)|data[i+1];
            if(low>=0xdc00&&low<=0xdfff){c=0x10000+((c-0xd800)<<10)+(low-0xdc00);i+=2;}
          }
        } else if(c>=128&&utf8){
          const len=c>=0xc2&&c<=0xdf?1:c>=0xe0&&c<=0xef?2:c>=0xf0&&c<=0xf4?3:0;
          let u=c&(127>>(len+1)),ok=len>0&&i+len<=n;
          for(let j=0;ok&&j<len;j++){
            const b=data[i+j];ok=(b&192)===128;u=(u<<6)|(b&63);
          }
          if(ok && (len!==2||u>=2048) && (len!==3||u>=65536) && u<=0x10ffff && (u<0xd800||u>0xdfff)){
            c=u;i+=len;
          }else c=0;
        } else if(c>=128){
          if(c>=0xa1&&c<=0xdf)c+=0xff61-0xa1;
          else if(isLead(c)&&isTrail(data[i])){
            const idx=(c<<8)|data[i];
            if(!lookup[idx]){
              pair[0]=c;pair[1]=data[i];
              const value=sjis.decode(pair);
              lookup[idx]=value.length===1?value.charCodeAt(0):65535;
            }
            c=lookup[idx];
            if(c!==65535&&c!==65533)i++;
          }else c=0;
        }
        if(c===32||c===9||c===10||c===13||c===0x3000){
          if(!chars.length)continue;
          if(c===10||c===13)lines++;
        }else if((c>=0x3400&&c<=0x9fff)||(c>=0xf900&&c<=0xfaff)||(c>=0x20000&&c<=0x323af)){
          kanji++;if(common[c])likely++;
        }else if(c>=0x3041&&c<=0x3096)hira++;
        else if(c>=0x30a1&&c<=0x30fa)kata++;
        else if(c>=0xff66&&c<=0xff9f)half++;
        else if(!((c>=33&&c<=126)||(c>=0x3000&&c<=0x303f)||(c>=0x30fb&&c<=0x30ff)||
          (c>=0xff01&&c<=0xff65)||(c>=0x2010&&c<=0x2026)||(c>=0x2600&&c<=0x26ff)||
          (c>=0x1f300&&c<=0x1faff)||c===0x2212||c===0x3231||c===0xb7)){
          if(chars.length)flush();
          continue;
        }
        if(!chars.length)offset=at;
        chars.push(c);
        if(chars.length>=MAX_LENGTH)flush();
      }
      if(chars.length)flush();
    }
    scan("utf-8",0);
    scan("shift_jis",0);
    scan("utf-16le",0);
    scan("utf-16le",1);
    for(let i=0;i<Math.min(n-1,2048);i++){
      if(data[i]===254&&data[i+1]===255){scan("utf-16be",i+2);break;}
    }
    return [...ranked.values()].sort((a,b)=>b.score-a.score||a.offset-b.offset)
      .slice(0,MAX_CANDIDATES).map(({offset,text,encoding})=>({offset,text,encoding}));
  }
  root.readMessages=readMessages;
  root.messageCandidates=messageCandidates;
})(typeof window==="undefined"?globalThis:window);

;
/* Offline, read-only ZIP/OPC resource extraction. No XML is attached to a DOM.
   Resource names are labels only. No filesystem paths or URIs are resolved. */
(() => {
  'use strict';
  const MiB=1048576, MAX_ENTRY=48*MiB, MAX_TOTAL=128*MiB, MAX_TEXT=500000;
  const crcTable=Uint32Array.from({length:256},(_,x)=>{
    for(let i=0;i<8;i++) x=(x>>>1)^((x&1)?0xedb88320:0);
    return x>>>0;
  });
  function crc32(b) {
    let crc=0xffffffff;
    for(let i=0;i<b.length;i++) crc=(crc>>>8)^crcTable[(crc^b[i])&255];
    return ~crc>>>0;
  }
  async function inflate(input, size) {
    // A small source chunk limits transient output even for dishonest size fields.
    let pos=0;
    const src=new ReadableStream({pull(controller) {
      if(pos===input.length) return controller.close();
      const end=Math.min(input.length,pos+4096);
      controller.enqueue(input.subarray(pos,end)); pos=end;
    }});
    const reader=src.pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    const out=new Uint8Array(size);
    let p=0;
    try {
      for(;;) {
        const {done,value}=await reader.read();
        if(done) break;
        if(p+value.length>size) throw Error();
        out.set(value,p); p+=value.length;
      }
      if(p!==size) throw Error();
      return out;
    } finally { await reader.cancel().catch(()=>{}); }
  }
  function decode(b, name=false, requireUtf8=false) {
    const read=enc=>new TextDecoder(enc,{fatal:true}).decode(b);
    if(!name) {
      if((b[0]===0xff && b[1]===0xfe) || (b[0]===60 && b[1]===0)) return read('utf-16le');
      if((b[0]===0xfe && b[1]===0xff) || (b[0]===0 && b[1]===60)) return read('utf-16be');
    }
    try { return read('utf-8'); }
    catch(err) { if(requireUtf8) throw err; return read('shift_jis'); }
  }
  function image(b) {
    if(b.length<12) return false;
    const h=new DataView(b.buffer,b.byteOffset,b.byteLength), magic=h.getUint32(0);
    return (magic===0x89504e47 && h.getUint32(4)===0x0d0a1a0a) ||
      (magic>>>8)===0xffd8ff || (magic>>>16)===0x424d ||
      (magic===0x47494638 && (b[4]===55 || b[4]===57) && b[5]===97) ||
      magic===0x49492a00 || magic===0x4d4d002a ||
      (magic===0x52494646 && h.getUint32(8)===0x57454250);
  }
  function unescapeXML(s) {
    return s.replace(/&([^;&\s]{1,16});/g,(orig,t)=>{
      const named={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"};
      if(Object.hasOwn(named,t)) return named[t];
      if(!/^#(?:[0-9]{1,8}|x[0-9a-fA-F]{1,6})$/.test(t)) throw Error();
      const n=t[1]==='x'?parseInt(t.slice(2),16):Number(t.slice(1));
      if((n<32 && ![9,10,13].includes(n)) || (n>=0xd800 && n<=0xdfff) || n>0x10ffff) throw Error();
      return String.fromCodePoint(n);
    });
  }
  // Tokenize only literal XPS Glyphs attributes. Ignore comments, CDATA, PIs
  // and all resource references, and reject DTDs or entity declarations.
  function pageText(xml) {
    const parts=[];
    let p=0, last=null, top=false, count=0;
    while((p=xml.indexOf('<',p))>=0) {
      if(++count>100000) throw Error();
      const tail=xml.startsWith('<!--',p)?'-->':xml.startsWith('<![CDATA[',p)?']]>':xml.startsWith('<?',p)?'?>':'';
      if(tail) {
        const j=xml.indexOf(tail,p+2);
        if(j<0) throw Error();
        p=j+tail.length; continue;
      }
      if(xml[p+1]==='!') throw Error();
      let q=p+1;
      for(;q<xml.length && xml[q]!=='>';q++) {
        if(xml[q]==='"' || xml[q]==="'") {
          q=xml.indexOf(xml[q],q+1); if(q<0) throw Error();
        }
      }
      if(q>=xml.length) throw Error();
      const tag=xml.slice(p+1,q); p=q+1;
      if(/^(?:[\w.-]+:)?FixedPage(?=\s|\/|$)/.test(tag)) top=true;
      const glyph=/^(?:[\w.-]+:)?Glyphs(?=\s|\/|$)/.exec(tag);
      if(!glyph || !top) continue;
      const attrs=Object.create(null);
      const re=/\s+([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;
      re.lastIndex=glyph[0].length;
      let match;
      while((match=re.exec(tag))) attrs[match[1]]=match[2]??match[3];
      if(!attrs.UnicodeString) continue;
      const text=unescapeXML(attrs.UnicodeString).replace(/^\{\}(?=\{)/,'');
      const x=Number(attrs.OriginX), y=Number(attrs.OriginY), size=Number(attrs.FontRenderingEmSize)||12;
      if(last) {
        const adjacent=Number.isFinite(x) && Number.isFinite(y) && Math.abs(y-last.y)<Math.max(0.5,size*0.12) && x>=last.x;
        const gap=adjacent && x-last.x>last.span+size*0.4;
        parts.push(adjacent?(gap?' ':''):'\n');
      }
      parts.push(text);
      last={x,y,span:size*text.length};
    }
    if(!top) throw Error();
    return parts.join('').trim();
  }
  const page=/\.fpage$/i, plain=/\.(?:txt|text)$/i;
  const recognized=/\.(?:jpe?g|jfif|png|bmp|tiff?|gif|webp)$/i;
  window.unpackPostcard=async function(bytes,mode='postcard') {
    const excel=mode==='xlsx',word=name=>mode==='word'&&name==='word/document.xml';
    if(!(bytes instanceof ArrayBuffer || bytes instanceof Uint8Array)) throw new TypeError('バイナリデータを指定してください。');
    const b=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes);
    const v=new DataView(b.buffer,b.byteOffset,b.byteLength), u16=p=>v.getUint16(p,true), u32=p=>v.getUint32(p,true);
    if(b.length<4 || ![0x04034b50,0x06054b50,0x08074b50].includes(u32(0))) return null;
    const files=[], chunks=[], warnings=new Set();
    let isXps=false, remaining=MAX_TOTAL, packedRemaining=MAX_TOTAL, letters=MAX_TEXT, errors=0;
    if(excel)remaining=40*MiB;
    const result=()=>({files,text:chunks.join('\n\n').slice(0,MAX_TEXT),warnings:[...warnings],isXps});
    const bad=()=>{warnings.add('ZIPの構造に不整合があり、読み取れません。');return result();};
    const limit=()=>warnings.add('容量または件数の上限に達したため、一部のデータを省略しました。');
    const corrupt=()=>{errors++;warnings.add('破損または形式の不一致がある項目を除外しました。');};
    let e=b.length-22;
    for(;e>=Math.max(0,b.length-65557);e--) if(u32(e)===0x06054b50 && e+22+u16(e+20)===b.length) break;
    if(e<Math.max(0,b.length-65557)) return bad();
    const count=u16(e+10), directory=u32(e+16), dirsize=u32(e+12);
    if(u16(e+4) || u16(e+6) || u16(e+8)!==count || count===65535 || directory===0xffffffff || dirsize===0xffffffff) {
      warnings.add('分割ZIPおよびZIP64形式は対象外です。'); return result();
    }
    if(count>4096 || dirsize>16*MiB) { limit(); return result(); }
    if(directory+dirsize!==e) return bad();
    let p=directory;
    const groups=new Map();
    for(let j=0;j<count;j++) {
      if(p+46>e || u32(p)!==0x02014b50) return bad();
      const flags=u16(p+8),method=u16(p+10),crc=u32(p+16),packed=u32(p+20),size=u32(p+24);
      const n=u16(p+28),offset=u32(p+42),nameBytes=b.subarray(p+46,p+46+n);
      const next=p+46+n+u16(p+30)+u16(p+32),disk=u16(p+34);
      if(next>e) return bad();
      p=next;
      if(!n || n>1024 || disk) { corrupt(); continue; }
      let raw;
      try { raw=decode(nameBytes,true,!!(flags&2048)).replace(/\\/g,'/'); }
      catch { corrupt(); continue; }
      if(raw.endsWith('/')) continue;
      if(mode==='ataNames'){
        if(!/(^\/|^[a-z]:|[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]|(?:^|\/)\.\.?(?:\/|$))/i.test(raw)&&/\.ata(?:\.bak)?$/i.test(raw))files.push({name:raw});
        continue
      }
      if(/(^\/|^[a-z]:|[\x00-\x1f\x7f]|(?:^|\/)\.\.?(?:\/|$))/i.test(raw)) { corrupt(); continue; }
      // OPC interleaving stores some resources as part/[0].piece, part/[1].last.piece.
      const piece=/\/\[(\d{1,6})\](\.last)?\.piece$/i.exec(raw);
      const name=piece?raw.slice(0,piece.index):raw;
      if(/\.(fpage|fdseq|fdoc)$/i.test(name)) isXps=true;
      if(excel){
        if(piece||!/^xl\/(?:workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|styles\.xml|worksheets\/sheet\d{1,6}\.xml)$/.test(name))continue;
      }else if(!word(name)&&/\.(?:odttf|ttf|otf|woff2?|rels|fdoc|fdseq|xml|icc|icm|exe|dll|lnk|csv|tsv)$/i.test(name)) continue;
      if(!groups.has(name)) groups.set(name,[]);
      groups.get(name).push({index:piece?+piece[1]:0, last:!piece || !!piece[2],flags,method,crc,packed,size,offset,nameBytes});
    }
    if(p!==e) return bad();
    if(mode==='ataNames')return result();
    async function read(entry) {
      const {flags,method,crc,packed,size,offset:i,nameBytes}=entry;
      if(i+30>directory || u32(i)!==0x04034b50 || u16(i+6)!==flags || u16(i+8)!==method ||
        u16(i+26)!==nameBytes.length || !nameBytes.every((c,k)=>c===b[i+30+k])) throw Error();
      if(!(flags&8) && (u32(i+14)!==crc || u32(i+18)!==packed || u32(i+22)!==size)) throw Error();
      const start=i+30+nameBytes.length+u16(i+28);
      if(start+packed>directory || (method===0 && packed!==size)) throw Error();
      const input=b.subarray(start,start+packed);
      const out=method===0?input:await inflate(input,size);
      if(out.length!==size || crc32(out)!==crc) throw Error();
      return out;
    }
    const rank=name=>excel?(name.startsWith('xl/worksheets/')?1:0):page.test(name)||word(name)?0:plain.test(name)?1:recognized.test(name)?2:3;
    const order=new Intl.Collator('ja',{numeric:true});
    const names=[...groups.keys()].sort((a,b)=>rank(a)-rank(b)||order.compare(a,b));
    for(const name of names) {
      if(errors>=16) { limit(); break; }
      const group=groups.get(name).sort((a,b)=>a.index-b.index);
      if(group.some((part,i)=>part.index!==i || part.last!==(i===group.length-1))) { corrupt(); continue; }
      if(group.some(part=>(part.flags&~0x80e) || ![0,8].includes(part.method))) {
        warnings.add('暗号化された項目や未対応の圧縮形式を除外しました。'); continue;
      }
      if(group.some(part=>part.method===8) && typeof DecompressionStream==='undefined') {
        warnings.add('ZIPの展開には最新版のChromeまたはEdgeを使用してください。');continue;
      }
      const size=group.reduce((s,x)=>s+x.size,0), packed=group.reduce((s,x)=>s+x.packed,0);
      if(!size) continue;
      const isText=page.test(name)||plain.test(name)||word(name);
      if(excel&&(size>12*MiB||files.length>=132)){limit();continue}
      if(size>remaining || packed>packedRemaining || size>(isText?4*MiB:MAX_ENTRY) || packed>MAX_ENTRY+MiB ||
        (isText && letters<=0) || (!isText && files.length>=64)) { limit(); continue; }
      remaining-=size; packedRemaining-=packed;
      try {
        let data;
        if(group.length===1) data=await read(group[0]);
        else {
          data=new Uint8Array(size); let at=0;
          for(const part of group) { data.set(await read(part),at); at+=part.size; }
        }
        if(excel){files.push({name,bytes:data});continue}
        if(isText) {
          const str=decode(data);
          if(/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(str)) throw Error();
          const txt=word(name)?window.postcardWordText(str):page.test(name)?pageText(str):str.replace(/\r\n?/g,'\n').trim();
          if(txt) {
            const available=Math.max(0,letters-(chunks.length?2:0));
            if(txt.length>available) limit();
            chunks.push(txt.slice(0,available));
            letters=available-Math.min(available,txt.length);
          }
        } else if(image(data)) files.push({name,bytes:data});
        else if(recognized.test(name)) corrupt();
      } catch { corrupt(); }
    }
    return result();
  };
})();

;
// Read-only MS-CFB v3/v4. Return copied bytes; never open an embedded object.
(function () {
  'use strict';
  const MiB = 1024 * 1024, MAX_INPUT = 64 * MiB, MAX_STREAM = 32 * MiB;
  const MAX_TOTAL = 48 * MiB, MAX_FILES = 256, MAX_DIR = 16384, MAX_DEPTH = 32;
  const END = 0xfffffffe, FREE = 0xffffffff;
  const signature = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
  const malformed = '複合ファイルの管理情報に不整合があり、読み取れない部分があります。';
  const skip = 'マクロ、実行ファイル、埋め込みオブジェクトなどを除外しました。';
  const exceeds = '複合ファイルの展開上限（256件、合計48 MiB）を超えるデータを除外しました。';
  function check(test) { if (!test) throw new Error('Invalid compound document'); }
  function starts(bytes, sig) { return sig.every((v, i) => bytes[i] === v); }
  function blockedName(name) {
    return /^(?:VBA|VBA_PROJECT|_VBA_PROJECT(?:_CUR)?|PROJECT(?:wm)?|Macros?|__SRP_\d+|ObjectPool|MBD[0-9a-f]{8}|Ole10Native|Package|CompObj|Ole|ObjInfo|Embedded Object\s*\d*)$/i.test(name)
      || /\.(?:exe|dll|com|bat|cmd|scr|pif|vbs?|vbe|js|jse|wsf|wsh|hta|msi|lnk|ps1|ocx|sys|cpl|jar|reg)$/i.test(name);
  }
  function blockedPayload(data) {
    return starts(data, [0x4d, 0x5a]) || starts(data, [0x7f, 0x45, 0x4c, 0x46])
      || starts(data, signature) || starts(data, [0x4c, 0, 0, 0, 1, 0x14, 2, 0]);
  }
  window.compoundParts = function compoundParts(input) {
    const bytes = ArrayBuffer.isView(input)
      ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
      : new Uint8Array(input);
    if (!starts(bytes, signature)) return null;
    const files = [], warnings = new Set();
    const result = () => ({files, warnings: Array.from(warnings)});
    if (bytes.length > MAX_INPUT) {
      warnings.add('複合ファイルが64 MiBを超えるため、展開を省略しました。');
      return result();
    }
    try {
      const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
      const u16 = pos => v.getUint16(pos, true), u32 = pos => v.getUint32(pos, true);
      check(bytes.length >= 512);
      const version = u16(26), shift = u16(30);
      check(((version === 3 && shift === 9) || (version === 4 && shift === 12))
        && u16(28) === 0xfffe && u16(32) === 6 && u32(56) === 4096);
      const size = 1 << shift, per = size / 4, n = Math.floor(bytes.length / size) - 1;
      check(n >= 2);
      if (bytes.length % size) warnings.add(malformed);
      const pos = sid => (sid + 1) * size;
      const busy = new Uint8Array(n);
      function reserve(id, used) {
        check(id < used.length && !used[id]);
        used[id] = 1;
        return id;
      }

      // DIFAT starts in the header and continues in linked sectors.
      const fat = [], fatCount = u32(44), difCount = u32(72);
      check(fatCount > 0 && fatCount <= n && difCount <= n);
      function addFat(offset, slots) {
        for (let i = 0; i < slots && fat.length < fatCount; i++) {
          fat.push(reserve(u32(offset + 4 * i), busy));
        }
      }
      addFat(76, 109);
      let dif = u32(68);
      for (let i = 0; i < difCount; i++) {
        const base = pos(reserve(dif, busy));
        addFat(base, per - 1);
        dif = u32(base + size - 4);
      }
      check(fat.length === fatCount);
      if (difCount && dif !== END) warnings.add(malformed);
      const next = (table, id) => {
        const sector = table[Math.floor(id / per)];
        check(sector !== undefined);
        return u32(pos(sector) + (id % per) * 4);
      };
      // No sector may be claimed twice, including across separate broken chains.
      function walk(first, count, table = fat, used = busy) {
        check(count <= used.length);
        const ids = [];
        let sid = first;
        for (let i = 0; i < count; i++) {
          ids.push(reserve(sid, used));
          sid = next(table, sid);
        }
        check(sid === END);
        return ids;
      }

      // Only traverse entries referenced by the root's directory tree.
      const dir = [], entriesPerSector = size / 128;
      let ds = u32(48);
      while (ds !== END) {
        if (dir.length * entriesPerSector >= MAX_DIR) {
          warnings.add('複合ファイルの管理項目が16,384件を超えたため、一部を省略しました。');
          break;
        }
        dir.push(reserve(ds, busy));
        ds = next(fat, ds);
      }
      if (version === 4 && dir.length !== u32(40)) warnings.add(malformed);
      function entry(id) {
        check(id < dir.length * entriesPerSector);
        const off = pos(dir[Math.floor(id / entriesPerSector)]) + (id % entriesPerSector) * 128;
        const length = version === 4 && u32(off + 124) ? Infinity : u32(off + 120);
        return {off, length, type: bytes[off + 66], left: u32(off + 68), right: u32(off + 72),
          child: u32(off + 76), first: u32(off + 116)};
      }
      function nameOf(off) {
        const len = u16(off + 64);
        check(len >= 4 && len <= 64 && !(len % 2) && u16(off + len - 2) === 0);
        let name = '';
        for (let i = 0; i < len - 2; i += 2) name += String.fromCharCode(u16(off + i));
        name = name.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').trim();
        check(name && !/^[.]+$/.test(name) && !/[\\/:]/.test(name));
        return name;
      }
      const root = entry(0);
      check(root.type === 5);
      let miniFat = [], pool = [], miniBusy = new Uint8Array(0);
      // Keep a sector map of the mini stream instead of copying the whole pool.
      try {
        const miniCount = u32(64);
        if (miniCount) miniFat = walk(u32(60), miniCount);
        if (root.length) {
          check(root.length <= bytes.length && root.length % 64 === 0);
          pool = walk(root.first, Math.ceil(root.length / size));
          miniBusy = new Uint8Array(root.length / 64);
        }
      } catch { warnings.add(malformed); }
      function unpack(item) {
        const mini = item.length < 4096;
        const chunk = mini ? 64 : size, count = Math.ceil(item.length / chunk);
        const chain = mini ? walk(item.first, count, miniFat, miniBusy) : walk(item.first, count);
        const data = new Uint8Array(item.length);
        let offset = 0;
        for (const sid of chain) {
          const start = mini ? pos(pool[Math.floor(sid * 64 / size)]) + (sid * 64 % size) : pos(sid);
          const len = Math.min(chunk, item.length - offset);
          data.set(bytes.subarray(start, start + len), offset);
          offset += len;
        }
        return data;
      }

      const seen = new Set([0]), todo = [];
      function push(id, path, depth) { if (id !== FREE) todo.push({id, path, depth}); }
      push(root.child, '', 0);
      let total = 0;
      while (todo.length) {
        const {id, path, depth} = todo.pop();
        try {
          check(!seen.has(id) && depth <= MAX_DEPTH);
          seen.add(id);
          const item = entry(id);
          push(item.right, path, depth);
          push(item.left, path, depth);
          check(item.type === 1 || item.type === 2);
          const name = nameOf(item.off);
          if (blockedName(name)) { warnings.add(skip); continue; }
          if (item.type === 1) {
            push(item.child, path + name + '/', depth + 1);
            continue;
          }
          if (!item.length) continue;
          if (item.length > MAX_STREAM) {
            warnings.add('32 MiBを超えるストリームを除外しました。');
            continue;
          }
          if (files.length >= MAX_FILES || total + item.length > MAX_TOTAL) {
            warnings.add(exceeds);
            continue;
          }
          const data = unpack(item);
          if (blockedPayload(data)) { warnings.add(skip); continue; }
          files.push({name: path + name, bytes: data});
          total += data.length;
        } catch { warnings.add(malformed); }
      }
    } catch { warnings.add(malformed); }
    return result();
  };
})();

;
// Local postcard inspection. Container names and binary strings are always untrusted data.
(() => {
'use strict';
const MB=1048576, enc=new TextEncoder();
const crcTable=Uint32Array.from({length:256},(_,x)=>{for(let i=0;i<8;i++)x=(x>>>1)^((x&1)?0xedb88320:0);return x>>>0});
const textFile=s=>new Blob(['\ufeff',s.replace(/\r?\n/g,'\r\n')],{type:'text/plain;charset=utf-8'});
async function zip(items,opts={}){
 if(opts.extended){if(items.length>35000||items.reduce((n,e)=>n+e.blob.size,0)>1024*MB)throw Error('ZIP が大きすぎます。名前や種類で絞り込んでください。')}else
 if(items.length>1500||items.reduce((n,e)=>n+e.blob.size,0)>192*MB)throw Error('素材が多いため、ファイルを分けて保存してください。');
 const parts=[],catalog=[];let off=0,dirSize=0;
 const now=new Date(),tm=(now.getHours()<<11)|(now.getMinutes()<<5)|(now.getSeconds()>>1),dt=((now.getFullYear()-1980)<<9)|((now.getMonth()+1)<<5)|now.getDate();
 let done=0;
 for(const item of items){
  const n=enc.encode(item.name),length=item.blob.size;
  if(opts.progress)opts.progress(++done,items.length);
  if(opts.stopped?.())throw Error('中止しました。');
  let c=0xffffffff;
  for(let pos=0;pos<length;pos+=2*MB){
   if(opts.stopped?.())throw Error('中止しました。');
   const bytes=new Uint8Array(await item.blob.slice(pos,pos+2*MB).arrayBuffer());
   if(bytes.length!==Math.min(2*MB,length-pos))throw Error('読み込み失敗');
   for(let j=0;j<bytes.length;j++)c=crcTable[(c^bytes[j])&255]^(c>>>8)
  }
  c=(~c)>>>0;
  const h=new DataView(new ArrayBuffer(30)),d=new DataView(new ArrayBuffer(46));
  h.setUint32(0,0x04034b50,true);h.setUint16(4,20,true);h.setUint16(6,2048,true);h.setUint16(10,tm,true);h.setUint16(12,dt,true);h.setUint32(14,c,true);
  h.setUint32(18,length,true);h.setUint32(22,length,true);h.setUint16(26,n.length,true);
  d.setUint32(0,0x02014b50,true);d.setUint16(4,20,true);new Uint8Array(d.buffer,6,26).set(new Uint8Array(h.buffer,4));d.setUint32(42,off,true);
  parts.push(h,n,item.blob);catalog.push(d,n);off+=30+n.length+length;dirSize+=46+n.length;
 }
 const tail=new DataView(new ArrayBuffer(22));tail.setUint32(0,0x06054b50,true);
 tail.setUint16(8,items.length,true);tail.setUint16(10,items.length,true);tail.setUint32(12,dirSize,true);tail.setUint32(16,off,true);
 return new Blob([...parts,...catalog,tail],{type:'application/zip'})
}
const allowed=f=>!(/\.(?:ata|vcf|wab|tsv|csv|tab|xls[xbm]?|lnk|exe|com|scr|sys|dll|bat|cmd|msi|ps1|js|vbs|svg|html?|hta|url|reg|jar|pif|iso)$/i.test(f.name)||/^(INDEX|README|Go-LICENSE)\.txt$/i.test(f.name));
const magic=(b,...a)=>a.every((v,i)=>v===b[i]);
const code=(b,start,n)=>String.fromCharCode(...b.subarray(start,start+n));
function media(b){
 if(magic(b,255,216,255))return 'image/jpeg';
 if(magic(b,137,80,78,71,13,10,26,10))return 'image/png';
 if(magic(b,66,77))return 'image/bmp';
 if(/^GIF8[79]a/.test(code(b,0,6)))return 'image/gif';
 if(code(b,0,4)==='RIFF'&&code(b,8,4)==='WEBP')return 'image/webp';
 if(magic(b,73,73,42,0)||magic(b,77,77,0,42))return 'image/tiff';
 return ''
}
function lines(data,begin,end){
 // Do not try to recover prose from the compressed pixels in a photograph.
 if(end<=begin)return [];
 return messageCandidates(data.subarray(begin,Math.min(begin+8*MB,end))).map(x=>({...x,offset:x.offset+begin}))
}
async function recover(data,filename,aborted=()=>false){
 const result={images:[],messages:[],warnings:[],format:'原稿候補',direct:false};
 const {warnings,images,messages}=result;
 if(magic(data,77,90)||magic(data,76,0,0,0,1,20)){warnings.push('実行ファイルまたはショートカットは読み込みません。');return result}
 const candidates=new Set();let collected=0;
 function addText(s,source,uncertain=false){
  if(!s||!s.trim()||candidates.has(s)||messages.length>=150||collected>=2*MB)return;
  candidates.add(s);if(s.length>2*MB-collected){warnings.push('長文のため一部だけ表示します。');s=s.slice(0,2*MB-collected);uncertain=true}
  messages.push({text:s,source,uncertain});collected+=s.length;
 }
 let streams=[{name:filename,bytes:data}],container=false,knownText=false;
 const printed=/\.o?xps$/i.test(filename);
 if(code(data,0,5)==='%PDF-'){
  result.format='PDF の印刷原稿';
  warnings.push('印刷時の配置は PDF 本体を開いて確認してください。この画面では一部の埋め込み画像だけを探します。')
 }
 try{
  if(magic(data,80,75,3,4)){
   const doc=await unpackPostcard(data,/\.docx$/i.test(filename)?'word':'postcard');
   if(doc){
    container=true;streams=doc.files;result.format=doc.isXps?'XPS の印刷原稿':/\.docx$/i.test(filename)?'Word 文書':'圧縮された原稿';
    warnings.push(...doc.warnings);
    if(doc.text)addText(doc.text,doc.isXps?'XPS の印刷文字（行順を確認）':'文書内の文章');
    if(doc.isXps)warnings.push('写真や印刷文字は部品ごとに取り出します。配置や縦書きは保存した XPS 本体で確認してください。');
   }
  }else if(magic(data,0xd0,0xcf,0x11,0xe0)){
   const doc=compoundParts(data);
   if(doc){
    warnings.push(...doc.warnings);
    streams=doc.files;container=true;result.format='複合ファイル内の素材';
   }
  }
 }catch{warnings.push('内部の保存形式を展開できませんでした。読み取れる部分を探します。')}
 if(printed&&!container)warnings.push('XPS を展開できません。新しい Edge または Chrome をお試しください。');
 let totalPixels=0,scanBudget=8*MB,parts=0,attempts=0,skipped=0;
 for(const {bytes:b,name} of streams){
  if(aborted())return result;
  if(++parts>256||images.length>=48||attempts>=80){warnings.push('部品数の上限まで確認しました。');break}
  if(!b?.length||magic(b,77,90))continue;
  const kind=media(b), resource=container?name.slice(0,100):'';
  if(!container&&kind){result.format=kind.slice(6).toUpperCase()+' 画像';result.direct=true}
  const isText=/\.(?:txt|rtf|text)$/i.test(name)||/^\{\\rtf/.test(code(b,0,6));
  const possibleText=!kind&&!/\.pdf$/i.test(name)&&(isText||(!container&&b.length<=2*MB&&!b.subarray(0,2000).includes(0)));
  let read=false;
  if(possibleText){
   const t=readMessages(b,name);
   if(t.complete||isText&&t.text){
    addText(t.text,(resource?resource+'　':'')+(t.encoding||'文章'),!t.complete);
    read=t.complete;
    if(!container&&t.complete)result.format=isText?'文面ファイル':'テキスト形式の原稿';
    if(!container)knownText=read
   }
   if(isText)warnings.push(...t.warnings);
   if(read&&!/^\{\\rtf/.test(code(b,0,6)))continue;
  }
  let matches=[];
  if(kind==='image/webp'||kind==='image/gif'||kind==='image/tiff'){
   matches=[{offset:0,length:b.length,mime:kind}];
  }else{
   const jpgs=findPictures(b);
   matches=jpgs.length===1&&jpgs[0].length===b.length?jpgs:[...jpgs,...findBitmaps(b)].sort((a,c)=>a.offset-c.offset);
  }
  if(!kind&&!read&&!/\.pdf$/i.test(name)&&scanBudget>0&&messages.length<150){
   let start=0;
   for(const range of [...matches,{offset:b.length,length:0}].slice(0,50)){
    const end=Math.min(start+scanBudget,range.offset);
    if(end-start>=4){
     scanBudget-=end-start;
     for(const t of lines(b,start,end))addText(t.text,(resource?resource+'　':'')+t.encoding+' ・ 位置 '+t.offset,true);
    }
    start=Math.max(start,range.offset+range.length);if(!scanBudget)break
   }
  }
  for(const m of matches){
   if(aborted())return result;
   if(images.length>=48||attempts++>=80){warnings.push('画像は最大 48 点まで表示します。');break}
   if(totalPixels>120000000){warnings.push('画像の合計画素数が上限に達しました。');break}
   const {mime,offset,length}=m,blob=m.blob||new Blob([b.subarray(offset,offset+length)],{type:mime});
   const ext=mime==='image/jpeg'?'jpg':mime.slice(6);
   const info={blob,ext,offset,length,source:resource||('位置 '+offset),dib:!!m.blob&&b[offset]!==66};
   if(ext==='tiff'){images.push({...info,noPreview:true});continue}
   let bitmap;
   try{
    bitmap=await createImageBitmap(blob);
    if(bitmap.width*bitmap.height>40000000||bitmap.width>16384||bitmap.height>16384){skipped++;continue}
    totalPixels+=bitmap.width*bitmap.height;
    images.push({...info,width:bitmap.width,height:bitmap.height})
   }catch{skipped++}finally{bitmap?.close()}
  }
 }
 if(skipped)warnings.push('大きすぎる画像や表示できない候補を '+skipped+' 点除外しました。');
 if(!result.direct&&!knownText&&!container&&!/\.pdf$/i.test(filename))warnings.push('独自形式の原稿は、画像や文章が部分的にしか見つからない場合があります。元の配置は宛名職人の印刷プレビューと照合してください。');
 if(!images.length&&!messages.length&&/\.atd$/i.test(filename)&&window.analyzeUndetectedATD&&!aborted()){
  await window.analyzeUndetectedATD(data,result,aborted)
 }
 if(!images.length&&!messages.length)warnings.push('取り出せる素材は見つかりませんでした。元の原稿は保管し、宛名職人で裏面の印刷用データを保存してください。');
 result.warnings=[...new Set(warnings)].slice(0,8);return result
}
function materialFiles(r,f,folder=''){
 const items=[],notes=['元のファイル　'+f.name,'種類　'+r.format,'画像は元のレイアウトと照合してください。',...r.warnings];
 r.images.forEach((x,i)=>{
  const name='image_'+String(i+1).padStart(2,'0')+'.'+x.ext;
  items.push({name:folder+name,blob:x.blob});
  notes.push(name+'　'+x.source+(x.dib?'　DIB に BMP ヘッダーを追加':''));
 });
 for(const uncertain of [false,true]){
  const arr=r.messages.filter(x=>x.uncertain===uncertain);
  if(!arr.length)continue;
  const text=(uncertain?'未確認の文章候補です。誤検出があるため原稿を確認してください。\n\n':'')+arr.map(x=>x.text).join('\n\n');
  items.push({name:folder+(uncertain?'candidates.txt':'message.txt'),blob:textFile(text)});
  for(const x of arr)notes.push((uncertain?'文字候補　':'文章　')+x.source)
 }
 items.push({name:folder+'info.txt',blob:textFile(notes.join('\n'))});return items;
}
window.HagakiRecovery={recover,materialFiles,allowed,zip,textFile}
})();

;
/* pako 1.0.11, browser inflate distribution, unmodified.
(The MIT License)

Copyright (C) 2014-2017 by Vitaly Puzrin and Andrei Tuputcyn

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
*/
// (C) 1995-2013 Jean-loup Gailly and Mark Adler
// (C) 2014-2017 Vitaly Puzrin and Andrey Tupitsin
//
// This software is provided 'as-is', without any express or implied
// warranty. In no event will the authors be held liable for any damages
// arising from the use of this software.
//
// Permission is granted to anyone to use this software for any purpose,
// including commercial applications, and to alter it and redistribute it
// freely, subject to the following restrictions:
//
// 1. The origin of this software must not be misrepresented; you must not
//   claim that you wrote the original software. If you use this software
//   in a product, an acknowledgment in the product documentation would be
//   appreciated but is not required.
// 2. Altered source versions must be plainly marked as such, and must not be
//   misrepresented as being the original software.
// 3. This notice may not be removed or altered from any source distribution.
;!function(e){if("object"==typeof exports&&"undefined"!=typeof module)module.exports=e();else if("function"==typeof define&&define.amd)define([],e);else{("undefined"!=typeof window?window:"undefined"!=typeof global?global:"undefined"!=typeof self?self:this).pako=e()}}(function(){return function r(o,s,f){function l(t,e){if(!s[t]){if(!o[t]){var i="function"==typeof require&&require;if(!e&&i)return i(t,!0);if(d)return d(t,!0);var n=new Error("Cannot find module '"+t+"'");throw n.code="MODULE_NOT_FOUND",n}var a=s[t]={exports:{}};o[t][0].call(a.exports,function(e){return l(o[t][1][e]||e)},a,a.exports,r,o,s,f)}return s[t].exports}for(var d="function"==typeof require&&require,e=0;e<f.length;e++)l(f[e]);return l}({1:[function(e,t,i){"use strict";var n="undefined"!=typeof Uint8Array&&"undefined"!=typeof Uint16Array&&"undefined"!=typeof Int32Array;i.assign=function(e){for(var t,i,n=Array.prototype.slice.call(arguments,1);n.length;){var a=n.shift();if(a){if("object"!=typeof a)throw new TypeError(a+"must be non-object");for(var r in a)t=a,i=r,Object.prototype.hasOwnProperty.call(t,i)&&(e[r]=a[r])}}return e},i.shrinkBuf=function(e,t){return e.length===t?e:e.subarray?e.subarray(0,t):(e.length=t,e)};var a={arraySet:function(e,t,i,n,a){if(t.subarray&&e.subarray)e.set(t.subarray(i,i+n),a);else for(var r=0;r<n;r++)e[a+r]=t[i+r]},flattenChunks:function(e){var t,i,n,a,r,o;for(t=n=0,i=e.length;t<i;t++)n+=e[t].length;for(o=new Uint8Array(n),t=a=0,i=e.length;t<i;t++)r=e[t],o.set(r,a),a+=r.length;return o}},r={arraySet:function(e,t,i,n,a){for(var r=0;r<n;r++)e[a+r]=t[i+r]},flattenChunks:function(e){return[].concat.apply([],e)}};i.setTyped=function(e){e?(i.Buf8=Uint8Array,i.Buf16=Uint16Array,i.Buf32=Int32Array,i.assign(i,a)):(i.Buf8=Array,i.Buf16=Array,i.Buf32=Array,i.assign(i,r))},i.setTyped(n)},{}],2:[function(e,t,i){"use strict";var f=e("./common"),a=!0,r=!0;try{String.fromCharCode.apply(null,[0])}catch(e){a=!1}try{String.fromCharCode.apply(null,new Uint8Array(1))}catch(e){r=!1}for(var l=new f.Buf8(256),n=0;n<256;n++)l[n]=252<=n?6:248<=n?5:240<=n?4:224<=n?3:192<=n?2:1;function d(e,t){if(t<65534&&(e.subarray&&r||!e.subarray&&a))return String.fromCharCode.apply(null,f.shrinkBuf(e,t));for(var i="",n=0;n<t;n++)i+=String.fromCharCode(e[n]);return i}l[254]=l[254]=1,i.string2buf=function(e){var t,i,n,a,r,o=e.length,s=0;for(a=0;a<o;a++)55296==(64512&(i=e.charCodeAt(a)))&&a+1<o&&56320==(64512&(n=e.charCodeAt(a+1)))&&(i=65536+(i-55296<<10)+(n-56320),a++),s+=i<128?1:i<2048?2:i<65536?3:4;for(t=new f.Buf8(s),a=r=0;r<s;a++)55296==(64512&(i=e.charCodeAt(a)))&&a+1<o&&56320==(64512&(n=e.charCodeAt(a+1)))&&(i=65536+(i-55296<<10)+(n-56320),a++),i<128?t[r++]=i:(i<2048?t[r++]=192|i>>>6:(i<65536?t[r++]=224|i>>>12:(t[r++]=240|i>>>18,t[r++]=128|i>>>12&63),t[r++]=128|i>>>6&63),t[r++]=128|63&i);return t},i.buf2binstring=function(e){return d(e,e.length)},i.binstring2buf=function(e){for(var t=new f.Buf8(e.length),i=0,n=t.length;i<n;i++)t[i]=e.charCodeAt(i);return t},i.buf2string=function(e,t){var i,n,a,r,o=t||e.length,s=new Array(2*o);for(i=n=0;i<o;)if((a=e[i++])<128)s[n++]=a;else if(4<(r=l[a]))s[n++]=65533,i+=r-1;else{for(a&=2===r?31:3===r?15:7;1<r&&i<o;)a=a<<6|63&e[i++],r--;1<r?s[n++]=65533:a<65536?s[n++]=a:(a-=65536,s[n++]=55296|a>>10&1023,s[n++]=56320|1023&a)}return d(s,n)},i.utf8border=function(e,t){var i;for((t=t||e.length)>e.length&&(t=e.length),i=t-1;0<=i&&128==(192&e[i]);)i--;return i<0?t:0===i?t:i+l[e[i]]>t?i:t}},{"./common":1}],3:[function(e,t,i){"use strict";t.exports=function(e,t,i,n){for(var a=65535&e|0,r=e>>>16&65535|0,o=0;0!==i;){for(i-=o=2e3<i?2e3:i;r=r+(a=a+t[n++]|0)|0,--o;);a%=65521,r%=65521}return a|r<<16|0}},{}],4:[function(e,t,i){"use strict";t.exports={Z_NO_FLUSH:0,Z_PARTIAL_FLUSH:1,Z_SYNC_FLUSH:2,Z_FULL_FLUSH:3,Z_FINISH:4,Z_BLOCK:5,Z_TREES:6,Z_OK:0,Z_STREAM_END:1,Z_NEED_DICT:2,Z_ERRNO:-1,Z_STREAM_ERROR:-2,Z_DATA_ERROR:-3,Z_BUF_ERROR:-5,Z_NO_COMPRESSION:0,Z_BEST_SPEED:1,Z_BEST_COMPRESSION:9,Z_DEFAULT_COMPRESSION:-1,Z_FILTERED:1,Z_HUFFMAN_ONLY:2,Z_RLE:3,Z_FIXED:4,Z_DEFAULT_STRATEGY:0,Z_BINARY:0,Z_TEXT:1,Z_UNKNOWN:2,Z_DEFLATED:8}},{}],5:[function(e,t,i){"use strict";var s=function(){for(var e,t=[],i=0;i<256;i++){e=i;for(var n=0;n<8;n++)e=1&e?3988292384^e>>>1:e>>>1;t[i]=e}return t}();t.exports=function(e,t,i,n){var a=s,r=n+i;e^=-1;for(var o=n;o<r;o++)e=e>>>8^a[255&(e^t[o])];return-1^e}},{}],6:[function(e,t,i){"use strict";t.exports=function(){this.text=0,this.time=0,this.xflags=0,this.os=0,this.extra=null,this.extra_len=0,this.name="",this.comment="",this.hcrc=0,this.done=!1}},{}],7:[function(e,t,i){"use strict";t.exports=function(e,t){var i,n,a,r,o,s,f,l,d,c,u,h,b,m,w,k,_,g,v,p,x,y,S,E,Z;i=e.state,n=e.next_in,E=e.input,a=n+(e.avail_in-5),r=e.next_out,Z=e.output,o=r-(t-e.avail_out),s=r+(e.avail_out-257),f=i.dmax,l=i.wsize,d=i.whave,c=i.wnext,u=i.window,h=i.hold,b=i.bits,m=i.lencode,w=i.distcode,k=(1<<i.lenbits)-1,_=(1<<i.distbits)-1;e:do{b<15&&(h+=E[n++]<<b,b+=8,h+=E[n++]<<b,b+=8),g=m[h&k];t:for(;;){if(h>>>=v=g>>>24,b-=v,0===(v=g>>>16&255))Z[r++]=65535&g;else{if(!(16&v)){if(0==(64&v)){g=m[(65535&g)+(h&(1<<v)-1)];continue t}if(32&v){i.mode=12;break e}e.msg="invalid literal/length code",i.mode=30;break e}p=65535&g,(v&=15)&&(b<v&&(h+=E[n++]<<b,b+=8),p+=h&(1<<v)-1,h>>>=v,b-=v),b<15&&(h+=E[n++]<<b,b+=8,h+=E[n++]<<b,b+=8),g=w[h&_];i:for(;;){if(h>>>=v=g>>>24,b-=v,!(16&(v=g>>>16&255))){if(0==(64&v)){g=w[(65535&g)+(h&(1<<v)-1)];continue i}e.msg="invalid distance code",i.mode=30;break e}if(x=65535&g,b<(v&=15)&&(h+=E[n++]<<b,(b+=8)<v&&(h+=E[n++]<<b,b+=8)),f<(x+=h&(1<<v)-1)){e.msg="invalid distance too far back",i.mode=30;break e}if(h>>>=v,b-=v,(v=r-o)<x){if(d<(v=x-v)&&i.sane){e.msg="invalid distance too far back",i.mode=30;break e}if(S=u,(y=0)===c){if(y+=l-v,v<p){for(p-=v;Z[r++]=u[y++],--v;);y=r-x,S=Z}}else if(c<v){if(y+=l+c-v,(v-=c)<p){for(p-=v;Z[r++]=u[y++],--v;);if(y=0,c<p){for(p-=v=c;Z[r++]=u[y++],--v;);y=r-x,S=Z}}}else if(y+=c-v,v<p){for(p-=v;Z[r++]=u[y++],--v;);y=r-x,S=Z}for(;2<p;)Z[r++]=S[y++],Z[r++]=S[y++],Z[r++]=S[y++],p-=3;p&&(Z[r++]=S[y++],1<p&&(Z[r++]=S[y++]))}else{for(y=r-x;Z[r++]=Z[y++],Z[r++]=Z[y++],Z[r++]=Z[y++],2<(p-=3););p&&(Z[r++]=Z[y++],1<p&&(Z[r++]=Z[y++]))}break}}break}}while(n<a&&r<s);n-=p=b>>3,h&=(1<<(b-=p<<3))-1,e.next_in=n,e.next_out=r,e.avail_in=n<a?a-n+5:5-(n-a),e.avail_out=r<s?s-r+257:257-(r-s),i.hold=h,i.bits=b}},{}],8:[function(e,t,i){"use strict";var z=e("../utils/common"),R=e("./adler32"),N=e("./crc32"),O=e("./inffast"),C=e("./inftrees"),I=1,D=2,T=0,U=-2,F=1,n=852,a=592;function L(e){return(e>>>24&255)+(e>>>8&65280)+((65280&e)<<8)+((255&e)<<24)}function r(){this.mode=0,this.last=!1,this.wrap=0,this.havedict=!1,this.flags=0,this.dmax=0,this.check=0,this.total=0,this.head=null,this.wbits=0,this.wsize=0,this.whave=0,this.wnext=0,this.window=null,this.hold=0,this.bits=0,this.length=0,this.offset=0,this.extra=0,this.lencode=null,this.distcode=null,this.lenbits=0,this.distbits=0,this.ncode=0,this.nlen=0,this.ndist=0,this.have=0,this.next=null,this.lens=new z.Buf16(320),this.work=new z.Buf16(288),this.lendyn=null,this.distdyn=null,this.sane=0,this.back=0,this.was=0}function o(e){var t;return e&&e.state?(t=e.state,e.total_in=e.total_out=t.total=0,e.msg="",t.wrap&&(e.adler=1&t.wrap),t.mode=F,t.last=0,t.havedict=0,t.dmax=32768,t.head=null,t.hold=0,t.bits=0,t.lencode=t.lendyn=new z.Buf32(n),t.distcode=t.distdyn=new z.Buf32(a),t.sane=1,t.back=-1,T):U}function s(e){var t;return e&&e.state?((t=e.state).wsize=0,t.whave=0,t.wnext=0,o(e)):U}function f(e,t){var i,n;return e&&e.state?(n=e.state,t<0?(i=0,t=-t):(i=1+(t>>4),t<48&&(t&=15)),t&&(t<8||15<t)?U:(null!==n.window&&n.wbits!==t&&(n.window=null),n.wrap=i,n.wbits=t,s(e))):U}function l(e,t){var i,n;return e?(n=new r,(e.state=n).window=null,(i=f(e,t))!==T&&(e.state=null),i):U}var d,c,u=!0;function H(e){if(u){var t;for(d=new z.Buf32(512),c=new z.Buf32(32),t=0;t<144;)e.lens[t++]=8;for(;t<256;)e.lens[t++]=9;for(;t<280;)e.lens[t++]=7;for(;t<288;)e.lens[t++]=8;for(C(I,e.lens,0,288,d,0,e.work,{bits:9}),t=0;t<32;)e.lens[t++]=5;C(D,e.lens,0,32,c,0,e.work,{bits:5}),u=!1}e.lencode=d,e.lenbits=9,e.distcode=c,e.distbits=5}function j(e,t,i,n){var a,r=e.state;return null===r.window&&(r.wsize=1<<r.wbits,r.wnext=0,r.whave=0,r.window=new z.Buf8(r.wsize)),n>=r.wsize?(z.arraySet(r.window,t,i-r.wsize,r.wsize,0),r.wnext=0,r.whave=r.wsize):(n<(a=r.wsize-r.wnext)&&(a=n),z.arraySet(r.window,t,i-n,a,r.wnext),(n-=a)?(z.arraySet(r.window,t,i-n,n,0),r.wnext=n,r.whave=r.wsize):(r.wnext+=a,r.wnext===r.wsize&&(r.wnext=0),r.whave<r.wsize&&(r.whave+=a))),0}i.inflateReset=s,i.inflateReset2=f,i.inflateResetKeep=o,i.inflateInit=function(e){return l(e,15)},i.inflateInit2=l,i.inflate=function(e,t){var i,n,a,r,o,s,f,l,d,c,u,h,b,m,w,k,_,g,v,p,x,y,S,E,Z=0,B=new z.Buf8(4),A=[16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15];if(!e||!e.state||!e.output||!e.input&&0!==e.avail_in)return U;12===(i=e.state).mode&&(i.mode=13),o=e.next_out,a=e.output,f=e.avail_out,r=e.next_in,n=e.input,s=e.avail_in,l=i.hold,d=i.bits,c=s,u=f,y=T;e:for(;;)switch(i.mode){case F:if(0===i.wrap){i.mode=13;break}for(;d<16;){if(0===s)break e;s--,l+=n[r++]<<d,d+=8}if(2&i.wrap&&35615===l){B[i.check=0]=255&l,B[1]=l>>>8&255,i.check=N(i.check,B,2,0),d=l=0,i.mode=2;break}if(i.flags=0,i.head&&(i.head.done=!1),!(1&i.wrap)||(((255&l)<<8)+(l>>8))%31){e.msg="incorrect header check",i.mode=30;break}if(8!=(15&l)){e.msg="unknown compression method",i.mode=30;break}if(d-=4,x=8+(15&(l>>>=4)),0===i.wbits)i.wbits=x;else if(x>i.wbits){e.msg="invalid window size",i.mode=30;break}i.dmax=1<<x,e.adler=i.check=1,i.mode=512&l?10:12,d=l=0;break;case 2:for(;d<16;){if(0===s)break e;s--,l+=n[r++]<<d,d+=8}if(i.flags=l,8!=(255&i.flags)){e.msg="unknown compression method",i.mode=30;break}if(57344&i.flags){e.msg="unknown header flags set",i.mode=30;break}i.head&&(i.head.text=l>>8&1),512&i.flags&&(B[0]=255&l,B[1]=l>>>8&255,i.check=N(i.check,B,2,0)),d=l=0,i.mode=3;case 3:for(;d<32;){if(0===s)break e;s--,l+=n[r++]<<d,d+=8}i.head&&(i.head.time=l),512&i.flags&&(B[0]=255&l,B[1]=l>>>8&255,B[2]=l>>>16&255,B[3]=l>>>24&255,i.check=N(i.check,B,4,0)),d=l=0,i.mode=4;case 4:for(;d<16;){if(0===s)break e;s--,l+=n[r++]<<d,d+=8}i.head&&(i.head.xflags=255&l,i.head.os=l>>8),512&i.flags&&(B[0]=255&l,B[1]=l>>>8&255,i.check=N(i.check,B,2,0)),d=l=0,i.mode=5;case 5:if(1024&i.flags){for(;d<16;){if(0===s)break e;s--,l+=n[r++]<<d,d+=8}i.length=l,i.head&&(i.head.extra_len=l),512&i.flags&&(B[0]=255&l,B[1]=l>>>8&255,i.check=N(i.check,B,2,0)),d=l=0}else i.head&&(i.head.extra=null);i.mode=6;case 6:if(1024&i.flags&&(s<(h=i.length)&&(h=s),h&&(i.head&&(x=i.head.extra_len-i.length,i.head.extra||(i.head.extra=new Array(i.head.extra_len)),z.arraySet(i.head.extra,n,r,h,x)),512&i.flags&&(i.check=N(i.check,n,h,r)),s-=h,r+=h,i.length-=h),i.length))break e;i.length=0,i.mode=7;case 7:if(2048&i.flags){if(0===s)break e;for(h=0;x=n[r+h++],i.head&&x&&i.length<65536&&(i.head.name+=String.fromCharCode(x)),x&&h<s;);if(512&i.flags&&(i.check=N(i.check,n,h,r)),s-=h,r+=h,x)break e}else i.head&&(i.head.name=null);i.length=0,i.mode=8;case 8:if(4096&i.flags){if(0===s)break e;for(h=0;x=n[r+h++],i.head&&x&&i.length<65536&&(i.head.comment+=String.fromCharCode(x)),x&&h<s;);if(512&i.flags&&(i.check=N(i.check,n,h,r)),s-=h,r+=h,x)break e}else i.head&&(i.head.comment=null);i.mode=9;case 9:if(512&i.flags){for(;d<16;){if(0===s)break e;s--,l+=n[r++]<<d,d+=8}if(l!==(65535&i.check)){e.msg="header crc mismatch",i.mode=30;break}d=l=0}i.head&&(i.head.hcrc=i.flags>>9&1,i.head.done=!0),e.adler=i.check=0,i.mode=12;break;case 10:for(;d<32;){if(0===s)break e;s--,l+=n[r++]<<d,d+=8}e.adler=i.check=L(l),d=l=0,i.mode=11;case 11:if(0===i.havedict)return e.next_out=o,e.avail_out=f,e.next_in=r,e.avail_in=s,i.hold=l,i.bits=d,2;e.adler=i.check=1,i.mode=12;case 12:if(5===t||6===t)break e;case 13:if(i.last){l>>>=7&d,d-=7&d,i.mode=27;break}for(;d<3;){if(0===s)break e;s--,l+=n[r++]<<d,d+=8}switch(i.last=1&l,d-=1,3&(l>>>=1)){case 0:i.mode=14;break;case 1:if(H(i),i.mode=20,6!==t)break;l>>>=2,d-=2;break e;case 2:i.mode=17;break;case 3:e.msg="invalid block type",i.mode=30}l>>>=2,d-=2;break;case 14:for(l>>>=7&d,d-=7&d;d<32;){if(0===s)break e;s--,l+=n[r++]<<d,d+=8}if((65535&l)!=(l>>>16^65535)){e.msg="invalid stored block lengths",i.mode=30;break}if(i.length=65535&l,d=l=0,i.mode=15,6===t)break e;case 15:i.mode=16;case 16:if(h=i.length){if(s<h&&(h=s),f<h&&(h=f),0===h)break e;z.arraySet(a,n,r,h,o),s-=h,r+=h,f-=h,o+=h,i.length-=h;break}i.mode=12;break;case 17:for(;d<14;){if(0===s)break e;s--,l+=n[r++]<<d,d+=8}if(i.nlen=257+(31&l),l>>>=5,d-=5,i.ndist=1+(31&l),l>>>=5,d-=5,i.ncode=4+(15&l),l>>>=4,d-=4,286<i.nlen||30<i.ndist){e.msg="too many length or distance symbols",i.mode=30;break}i.have=0,i.mode=18;case 18:for(;i.have<i.ncode;){for(;d<3;){if(0===s)break e;s--,l+=n[r++]<<d,d+=8}i.lens[A[i.have++]]=7&l,l>>>=3,d-=3}for(;i.have<19;)i.lens[A[i.have++]]=0;if(i.lencode=i.lendyn,i.lenbits=7,S={bits:i.lenbits},y=C(0,i.lens,0,19,i.lencode,0,i.work,S),i.lenbits=S.bits,y){e.msg="invalid code lengths set",i.mode=30;break}i.have=0,i.mode=19;case 19:for(;i.have<i.nlen+i.ndist;){for(;k=(Z=i.lencode[l&(1<<i.lenbits)-1])>>>16&255,_=65535&Z,!((w=Z>>>24)<=d);){if(0===s)break e;s--,l+=n[r++]<<d,d+=8}if(_<16)l>>>=w,d-=w,i.lens[i.have++]=_;else{if(16===_){for(E=w+2;d<E;){if(0===s)break e;s--,l+=n[r++]<<d,d+=8}if(l>>>=w,d-=w,0===i.have){e.msg="invalid bit length repeat",i.mode=30;break}x=i.lens[i.have-1],h=3+(3&l),l>>>=2,d-=2}else if(17===_){for(E=w+3;d<E;){if(0===s)break e;s--,l+=n[r++]<<d,d+=8}d-=w,x=0,h=3+(7&(l>>>=w)),l>>>=3,d-=3}else{for(E=w+7;d<E;){if(0===s)break e;s--,l+=n[r++]<<d,d+=8}d-=w,x=0,h=11+(127&(l>>>=w)),l>>>=7,d-=7}if(i.have+h>i.nlen+i.ndist){e.msg="invalid bit length repeat",i.mode=30;break}for(;h--;)i.lens[i.have++]=x}}if(30===i.mode)break;if(0===i.lens[256]){e.msg="invalid code -- missing end-of-block",i.mode=30;break}if(i.lenbits=9,S={bits:i.lenbits},y=C(I,i.lens,0,i.nlen,i.lencode,0,i.work,S),i.lenbits=S.bits,y){e.msg="invalid literal/lengths set",i.mode=30;break}if(i.distbits=6,i.distcode=i.distdyn,S={bits:i.distbits},y=C(D,i.lens,i.nlen,i.ndist,i.distcode,0,i.work,S),i.distbits=S.bits,y){e.msg="invalid distances set",i.mode=30;break}if(i.mode=20,6===t)break e;case 20:i.mode=21;case 21:if(6<=s&&258<=f){e.next_out=o,e.avail_out=f,e.next_in=r,e.avail_in=s,i.hold=l,i.bits=d,O(e,u),o=e.next_out,a=e.output,f=e.avail_out,r=e.next_in,n=e.input,s=e.avail_in,l=i.hold,d=i.bits,12===i.mode&&(i.back=-1);break}for(i.back=0;k=(Z=i.lencode[l&(1<<i.lenbits)-1])>>>16&255,_=65535&Z,!((w=Z>>>24)<=d);){if(0===s)break e;s--,l+=n[r++]<<d,d+=8}if(k&&0==(240&k)){for(g=w,v=k,p=_;k=(Z=i.lencode[p+((l&(1<<g+v)-1)>>g)])>>>16&255,_=65535&Z,!(g+(w=Z>>>24)<=d);){if(0===s)break e;s--,l+=n[r++]<<d,d+=8}l>>>=g,d-=g,i.back+=g}if(l>>>=w,d-=w,i.back+=w,i.length=_,0===k){i.mode=26;break}if(32&k){i.back=-1,i.mode=12;break}if(64&k){e.msg="invalid literal/length code",i.mode=30;break}i.extra=15&k,i.mode=22;case 22:if(i.extra){for(E=i.extra;d<E;){if(0===s)break e;s--,l+=n[r++]<<d,d+=8}i.length+=l&(1<<i.extra)-1,l>>>=i.extra,d-=i.extra,i.back+=i.extra}i.was=i.length,i.mode=23;case 23:for(;k=(Z=i.distcode[l&(1<<i.distbits)-1])>>>16&255,_=65535&Z,!((w=Z>>>24)<=d);){if(0===s)break e;s--,l+=n[r++]<<d,d+=8}if(0==(240&k)){for(g=w,v=k,p=_;k=(Z=i.distcode[p+((l&(1<<g+v)-1)>>g)])>>>16&255,_=65535&Z,!(g+(w=Z>>>24)<=d);){if(0===s)break e;s--,l+=n[r++]<<d,d+=8}l>>>=g,d-=g,i.back+=g}if(l>>>=w,d-=w,i.back+=w,64&k){e.msg="invalid distance code",i.mode=30;break}i.offset=_,i.extra=15&k,i.mode=24;case 24:if(i.extra){for(E=i.extra;d<E;){if(0===s)break e;s--,l+=n[r++]<<d,d+=8}i.offset+=l&(1<<i.extra)-1,l>>>=i.extra,d-=i.extra,i.back+=i.extra}if(i.offset>i.dmax){e.msg="invalid distance too far back",i.mode=30;break}i.mode=25;case 25:if(0===f)break e;if(h=u-f,i.offset>h){if((h=i.offset-h)>i.whave&&i.sane){e.msg="invalid distance too far back",i.mode=30;break}h>i.wnext?(h-=i.wnext,b=i.wsize-h):b=i.wnext-h,h>i.length&&(h=i.length),m=i.window}else m=a,b=o-i.offset,h=i.length;for(f<h&&(h=f),f-=h,i.length-=h;a[o++]=m[b++],--h;);0===i.length&&(i.mode=21);break;case 26:if(0===f)break e;a[o++]=i.length,f--,i.mode=21;break;case 27:if(i.wrap){for(;d<32;){if(0===s)break e;s--,l|=n[r++]<<d,d+=8}if(u-=f,e.total_out+=u,i.total+=u,u&&(e.adler=i.check=i.flags?N(i.check,a,u,o-u):R(i.check,a,u,o-u)),u=f,(i.flags?l:L(l))!==i.check){e.msg="incorrect data check",i.mode=30;break}d=l=0}i.mode=28;case 28:if(i.wrap&&i.flags){for(;d<32;){if(0===s)break e;s--,l+=n[r++]<<d,d+=8}if(l!==(4294967295&i.total)){e.msg="incorrect length check",i.mode=30;break}d=l=0}i.mode=29;case 29:y=1;break e;case 30:y=-3;break e;case 31:return-4;case 32:default:return U}return e.next_out=o,e.avail_out=f,e.next_in=r,e.avail_in=s,i.hold=l,i.bits=d,(i.wsize||u!==e.avail_out&&i.mode<30&&(i.mode<27||4!==t))&&j(e,e.output,e.next_out,u-e.avail_out)?(i.mode=31,-4):(c-=e.avail_in,u-=e.avail_out,e.total_in+=c,e.total_out+=u,i.total+=u,i.wrap&&u&&(e.adler=i.check=i.flags?N(i.check,a,u,e.next_out-u):R(i.check,a,u,e.next_out-u)),e.data_type=i.bits+(i.last?64:0)+(12===i.mode?128:0)+(20===i.mode||15===i.mode?256:0),(0===c&&0===u||4===t)&&y===T&&(y=-5),y)},i.inflateEnd=function(e){if(!e||!e.state)return U;var t=e.state;return t.window&&(t.window=null),e.state=null,T},i.inflateGetHeader=function(e,t){var i;return e&&e.state?0==(2&(i=e.state).wrap)?U:((i.head=t).done=!1,T):U},i.inflateSetDictionary=function(e,t){var i,n=t.length;return e&&e.state?0!==(i=e.state).wrap&&11!==i.mode?U:11===i.mode&&R(1,t,n,0)!==i.check?-3:j(e,t,n,n)?(i.mode=31,-4):(i.havedict=1,T):U},i.inflateInfo="pako inflate (from Nodeca project)"},{"../utils/common":1,"./adler32":3,"./crc32":5,"./inffast":7,"./inftrees":9}],9:[function(e,t,i){"use strict";var I=e("../utils/common"),D=[3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258,0,0],T=[16,16,16,16,16,16,16,16,17,17,17,17,18,18,18,18,19,19,19,19,20,20,20,20,21,21,21,21,16,72,78],U=[1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577,0,0],F=[16,16,16,16,17,17,18,18,19,19,20,20,21,21,22,22,23,23,24,24,25,25,26,26,27,27,28,28,29,29,64,64];t.exports=function(e,t,i,n,a,r,o,s){var f,l,d,c,u,h,b,m,w,k=s.bits,_=0,g=0,v=0,p=0,x=0,y=0,S=0,E=0,Z=0,B=0,A=null,z=0,R=new I.Buf16(16),N=new I.Buf16(16),O=null,C=0;for(_=0;_<=15;_++)R[_]=0;for(g=0;g<n;g++)R[t[i+g]]++;for(x=k,p=15;1<=p&&0===R[p];p--);if(p<x&&(x=p),0===p)return a[r++]=20971520,a[r++]=20971520,s.bits=1,0;for(v=1;v<p&&0===R[v];v++);for(x<v&&(x=v),_=E=1;_<=15;_++)if(E<<=1,(E-=R[_])<0)return-1;if(0<E&&(0===e||1!==p))return-1;for(N[1]=0,_=1;_<15;_++)N[_+1]=N[_]+R[_];for(g=0;g<n;g++)0!==t[i+g]&&(o[N[t[i+g]]++]=g);if(0===e?(A=O=o,h=19):1===e?(A=D,z-=257,O=T,C-=257,h=256):(A=U,O=F,h=-1),_=v,u=r,S=g=B=0,d=-1,c=(Z=1<<(y=x))-1,1===e&&852<Z||2===e&&592<Z)return 1;for(;;){for(b=_-S,o[g]<h?(m=0,w=o[g]):o[g]>h?(m=O[C+o[g]],w=A[z+o[g]]):(m=96,w=0),f=1<<_-S,v=l=1<<y;a[u+(B>>S)+(l-=f)]=b<<24|m<<16|w|0,0!==l;);for(f=1<<_-1;B&f;)f>>=1;if(0!==f?(B&=f-1,B+=f):B=0,g++,0==--R[_]){if(_===p)break;_=t[i+o[g]]}if(x<_&&(B&c)!==d){for(0===S&&(S=x),u+=v,E=1<<(y=_-S);y+S<p&&!((E-=R[y+S])<=0);)y++,E<<=1;if(Z+=1<<y,1===e&&852<Z||2===e&&592<Z)return 1;a[d=B&c]=x<<24|y<<16|u-r|0}}return 0!==B&&(a[u+B]=_-S<<24|64<<16|0),s.bits=x,0}},{"../utils/common":1}],10:[function(e,t,i){"use strict";t.exports={2:"need dictionary",1:"stream end",0:"","-1":"file error","-2":"stream error","-3":"data error","-4":"insufficient memory","-5":"buffer error","-6":"incompatible version"}},{}],11:[function(e,t,i){"use strict";t.exports=function(){this.input=null,this.next_in=0,this.avail_in=0,this.total_in=0,this.output=null,this.next_out=0,this.avail_out=0,this.total_out=0,this.msg="",this.state=null,this.data_type=2,this.adler=0}},{}],"/lib/inflate.js":[function(e,t,i){"use strict";var c=e("./zlib/inflate"),u=e("./utils/common"),h=e("./utils/strings"),b=e("./zlib/constants"),n=e("./zlib/messages"),a=e("./zlib/zstream"),r=e("./zlib/gzheader"),m=Object.prototype.toString;function o(e){if(!(this instanceof o))return new o(e);this.options=u.assign({chunkSize:16384,windowBits:0,to:""},e||{});var t=this.options;t.raw&&0<=t.windowBits&&t.windowBits<16&&(t.windowBits=-t.windowBits,0===t.windowBits&&(t.windowBits=-15)),!(0<=t.windowBits&&t.windowBits<16)||e&&e.windowBits||(t.windowBits+=32),15<t.windowBits&&t.windowBits<48&&0==(15&t.windowBits)&&(t.windowBits|=15),this.err=0,this.msg="",this.ended=!1,this.chunks=[],this.strm=new a,this.strm.avail_out=0;var i=c.inflateInit2(this.strm,t.windowBits);if(i!==b.Z_OK)throw new Error(n[i]);if(this.header=new r,c.inflateGetHeader(this.strm,this.header),t.dictionary&&("string"==typeof t.dictionary?t.dictionary=h.string2buf(t.dictionary):"[object ArrayBuffer]"===m.call(t.dictionary)&&(t.dictionary=new Uint8Array(t.dictionary)),t.raw&&(i=c.inflateSetDictionary(this.strm,t.dictionary))!==b.Z_OK))throw new Error(n[i])}function s(e,t){var i=new o(t);if(i.push(e,!0),i.err)throw i.msg||n[i.err];return i.result}o.prototype.push=function(e,t){var i,n,a,r,o,s=this.strm,f=this.options.chunkSize,l=this.options.dictionary,d=!1;if(this.ended)return!1;n=t===~~t?t:!0===t?b.Z_FINISH:b.Z_NO_FLUSH,"string"==typeof e?s.input=h.binstring2buf(e):"[object ArrayBuffer]"===m.call(e)?s.input=new Uint8Array(e):s.input=e,s.next_in=0,s.avail_in=s.input.length;do{if(0===s.avail_out&&(s.output=new u.Buf8(f),s.next_out=0,s.avail_out=f),(i=c.inflate(s,b.Z_NO_FLUSH))===b.Z_NEED_DICT&&l&&(i=c.inflateSetDictionary(this.strm,l)),i===b.Z_BUF_ERROR&&!0===d&&(i=b.Z_OK,d=!1),i!==b.Z_STREAM_END&&i!==b.Z_OK)return this.onEnd(i),!(this.ended=!0);s.next_out&&(0!==s.avail_out&&i!==b.Z_STREAM_END&&(0!==s.avail_in||n!==b.Z_FINISH&&n!==b.Z_SYNC_FLUSH)||("string"===this.options.to?(a=h.utf8border(s.output,s.next_out),r=s.next_out-a,o=h.buf2string(s.output,a),s.next_out=r,s.avail_out=f-r,r&&u.arraySet(s.output,s.output,a,r,0),this.onData(o)):this.onData(u.shrinkBuf(s.output,s.next_out)))),0===s.avail_in&&0===s.avail_out&&(d=!0)}while((0<s.avail_in||0===s.avail_out)&&i!==b.Z_STREAM_END);return i===b.Z_STREAM_END&&(n=b.Z_FINISH),n===b.Z_FINISH?(i=c.inflateEnd(this.strm),this.onEnd(i),this.ended=!0,i===b.Z_OK):n!==b.Z_SYNC_FLUSH||(this.onEnd(b.Z_OK),!(s.avail_out=0))},o.prototype.onData=function(e){this.chunks.push(e)},o.prototype.onEnd=function(e){e===b.Z_OK&&("string"===this.options.to?this.result=this.chunks.join(""):this.result=u.flattenChunks(this.chunks)),this.chunks=[],this.err=e,this.msg=this.strm.msg},i.Inflate=o,i.inflate=s,i.inflateRaw=function(e,t){return(t=t||{}).raw=!0,s(e,t)},i.ungzip=s},{"./utils/common":1,"./utils/strings":2,"./zlib/constants":4,"./zlib/gzheader":6,"./zlib/inflate":8,"./zlib/messages":10,"./zlib/zstream":11}]},{},[])("/lib/inflate.js")});
;

;
// Searches only for recognizable Japanese greetings. Byte positions are candidates, not records.
(function(root){
  'use strict';
  const words=('迎春 賀正 賀春 恭賀新年 恭賀新春 謹賀新年 謹賀新春 謹賀新歳 頌春 初春 寿春 新春 新年 御慶 元旦 '+
    '笑門来福 謹んで 明けまして あけまして おめでとう お慶び お喜び お祝い 御祝 お見舞い 見舞い申し 暑中 残暑 寒中 喪中 '+
    'ご挨拶 ご無沙汰 ご健勝 ご多幸 ご健康 御健康 心より お祈り 御礼 お礼 お世話 お世話にな お引越し 引っ越し '+
    '転居 結婚 出産 誕生 お知らせ お過ごし いかが ご案内 お願い こちらこそ 今年も 本年も 旧年中 昨年は '+
    'よろしく 宜しく ありがとう 有難う 申し上げ 申しあげ いたします 致します ございます ご報告 クリスマス').split(' ');
  const short=/^(?:迎春|賀正|賀春|頌春|初春|寿春|新春|新年|御慶|元旦)$/;
  const strong=/恭賀新[年春]|謹賀新[年春歳]|笑門来福|(?:明け|あけ)まして|おめでとう|ありがとう|引っ越し|お引越し|(?:暑中|残暑|寒中)(?:お|御)?見舞|(?:お|御)世話にな|(?:お|御)祈り申|(?:ご|御)健勝|(?:ご|御)多幸|(?:ご|御)無沙汰|(?:申し上げ|申しあげ|お願いいた|お願い致|よろしく|宜しく|お過ごし|お知らせ|お見舞い|ご挨拶|お祝い|ご報告|ご案内|クリスマス)/;
  const grammar=/ます|ました|ません|ましょう|です|でしょう|ください|下さい|ござい|ように|しました|申し|いたし|致し|おりま|申し上げ|いたす|いたせ|およろこび/;
  const meta=/[a-zA-Z\\/:@#<>_=~%]|[.．][a-zA-Zａ-ｚＡ-Ｚ]|フォント|ゴシック|明朝|書体|楷書|行書|教科書体|篆書|隷書|筆文字|素材|テンプレート|デザイン|イラスト|ファイル|サンプル|レイアウト|印刷|縦書|横書|賀詞|年賀状用|クリップアート|データ|見本/;
  let index;
  function build(){
    const groups=new Map(),tokens=[...new Set(words.map(x=>x.slice(0,2)))];
    const required=new Set(tokens.join(''));
    for(const enc of ['shift_jis','utf-16be','utf-16le','utf-8','euc-jp']){
      const decoder=new TextDecoder(enc),chars=new Map(),legacy=enc==='shift_jis'||enc==='euc-jp';
      const width=enc==='utf-8'?3:2;
      if(legacy){
        // Reverse only the small set of two-byte Japanese glyphs used as anchors.
        const pair=new Uint8Array(2);
        for(let a=enc==='euc-jp'?0xa1:0x81;a<=(enc==='euc-jp'?0xfe:0xef);a++){
          if(enc==='shift_jis'&&a>=0xa0&&a<0xe0)continue;
          pair[0]=a;
          for(let b=enc==='euc-jp'?0xa1:0x40;b<=(enc==='euc-jp'?0xfe:0xfc);b++){
            pair[1]=b;const c=decoder.decode(pair);
            if(required.has(c)&&!chars.has(c))chars.set(c,[a,b]);
          }
        }
      }else for(const c of required){
        const u=c.charCodeAt(0);
        chars.set(c,enc==='utf-8'?[...new TextEncoder().encode(c)]:enc==='utf-16be'?[u>>8,u&255]:[u&255,u>>8]);
      }
      for(const [stride,gap,desc] of legacy?[[1,0,''],[2,1,'／各バイト間に NUL'],[1,1,'／各文字間に NUL'],[1,2,'／各文字間に NUL×2']]:[[1,0,'']]){
        const info={enc,decoder,width,stride,gap,label:enc+desc};
        for(const t of tokens){
          const x=chars.get(t[0]),y=chars.get(t[1]);
          if(!x||!y)continue;
          const sig=[];
          for(const seq of [x,y]){
            if(sig.length)for(let j=0;j<gap;j++)sig.push(0);
            for(let i=0;i<seq.length;i++){if(i&&stride===2)sig.push(0);sig.push(seq[i]);}
          }
          const key=(sig[0]<<8)|sig[1];
          if(!groups.has(key))groups.set(key,[]);
          groups.get(key).push({info,sig,t});
        }
      }
    }
    return groups;
  }
  root.atdPhrases=function(bytes){
    const b=(bytes instanceof Uint8Array?bytes:new Uint8Array(bytes)).subarray(0,8*1048576);
    if(b.length<4)return [];
    index=index||build();
    const out=[],seen=new Set(),covered=new Map(),buf=new Uint8Array(3);
    const boundary=x=>x===undefined||x===0||x===10||x===13||x===9||x===0xff;
    function phrase(p,{info,sig,t}){
      const {enc,decoder,width,stride,gap,label}=info;
      const span=(width-1)*stride+1;
      const ascii=enc!=='utf-16le'&&enc!=='utf-16be';
      function one(start,size){
        if(start<0||start+(size-1)*stride>=b.length)return '';
        for(let i=0;i<size;i++){
          if(i&&stride===2&&b[start+i*stride-1]!==0)return '';
          buf[i]=b[start+i*stride];
        }
        const c=decoder.decode(buf.subarray(0,size));
        if(c.length!==1||!/[一-鿿ぁ-ヿ豈-﫿、。〒々〇「」『』（）・，．：！？～〜ー　０-９Ａ-Ｚａ-ｚ\x20-\x7e\t\n\r]/.test(c))return '';
        return c;
      }
      let lo=p,hi=p+sig.length,text=t;
      const pad=i=>!gap||(b[i]===0&&(gap===1||b[i+1]===0));
      for(let n=0;n<200;n++){
        if(!pad(lo-gap))break;
        const end=lo-gap;
        let c=one(end-span,width),len=span;
        if(!c&&ascii&&end>0&&b[end-1]<128){c=one(end-1,1);len=1;}
        if(!c)break;
        lo=end-len;text=c+text;
      }
      for(let n=0;n<400;n++){
        if(!pad(hi))break;
        const start=hi+gap;
        const size=ascii&&b[start]<128?1:width;
        const c=one(start,size);
        if(!c)break;
        hi=start+(size-1)*stride+1;text+=c;
      }
      covered.set(info,hi);
      if(meta.test(text.normalize('NFKC')))return;
      const left=text.match(/^\s*/)[0];
      for(const c of left)lo+=(ascii&&c.charCodeAt(0)<128?1:span)+gap;
      text=text.trim().replace(/\r\n?/g,'\n');
      if(!text)return;
      const flat=text.replace(/\s/g,'');
      const marker=short.test(flat),isPhrase=strong.test(flat);
      const kana=(flat.match(/[ぁ-ゖ]/g)||[]).length;
      const leftEdge=lo===0||boundary(b[lo-1])||[2,4,6,7,8].includes(b[lo-1]);
      const rightEdge=hi>=b.length||boundary(b[hi]);
      if(marker){
        if(!leftEdge||!rightEdge)return;
      }else if(!isPhrase&&!(kana>=4&&grammar.test(flat)&&words.some(w=>flat.includes(w))))return;
      if(!marker&&!kana&&!/^(?:謹賀新[年春歳]|恭賀新[年春]|笑門来福)(?:[令和平成昭一二三四五六七八九十〇元年月日旦0-9０-９]+)?$/.test(flat))return;
      if(!isPhrase&&!marker&&flat.length<6)return;
      if((flat.match(/[一-鿿ぁ-ヿ豈-﫿]/g)||[]).length*2<flat.length)return;
      // Kana can coincide in byte-shifted UTF-16. Prefer the aligned run with the most greeting evidence.
      const score=(leftEdge?6:0)+(rightEdge?6:0)+words.filter(w=>flat.includes(w)).length*10+Math.min(12,kana);
      out.push({offset:lo,end:hi,score,text,encoding:label});
    }
    let budget=4000000,attempts=0;
    outer:for(let p=0;p+3<b.length;p++){
      if(!b[p])continue;
      const group=index.get((b[p]<<8)|b[p+1]);
      if(!group)continue;
      for(const hit of group){
        if(--budget<=0)break outer;
        if((covered.get(hit.info)||0)>p)continue;
        const s=hit.sig;
        let j=2;
        while(j<s.length&&s[j]===b[p+j])j++;
        if(j!==s.length)continue;
        if(++attempts>512)break outer;
        phrase(p,hit);
        if(out.length>=64)break outer;
      }
    }
    const chosen=[];
    for(const x of out.sort((a,b)=>b.score-a.score||a.offset-b.offset)){
      if(chosen.some(y=>x.offset<y.end&&y.offset<x.end))continue;
      chosen.push(x);
    }
    return chosen.sort((a,b)=>a.offset-b.offset).filter(x=>!seen.has(x.text)&&seen.add(x.text))
      .map(({offset,text,encoding})=>({offset,text,encoding}));
  };
})(typeof window==='undefined'?globalThis:window);

;
// Additional contiguous ATD assets. No pixel decompression here. The caller
// must verify every Blob using an image decoder before display/export.
(() => {
  'use strict';
  const MB=1048576,valid=(w,h)=>w>0 && h>0 && w<=16384 && h<=16384 && w*h<=40000000;
  window.atdExtraPics=function(b){
    if(!(b instanceof Uint8Array))throw TypeError('バイナリデータを指定してください。');
    const v=new DataView(b.buffer,b.byteOffset,b.byteLength), u16=i=>v.getUint16(i,true);
    const u24=i=>u16(i)+b[i+2]*65536,u32=i=>v.getUint32(i,true), tag=i=>v.getUint32(i);
    const found=[];
    let work=4*b.length+65536,space=64*MB, pixels=80000000;
    function gif(i,end){
      if(i+14>end || tag(i)!==0x47494638 || (b[i+4]!==55 && b[i+4]!==57) || b[i+5]!==97)return;
      const width=u16(i+6),height=u16(i+8),gct=(b[i+10]&128)?2<<(b[i+10]&7):0;
      if(!valid(width,height) || (gct && b[i+11]>=gct))return;
      let p=i+13+gct*3,frames=0;
      function blocks(required){
        let total=0;
        while(p<end && --work>0){
          const n=b[p++];
          if(!n)return !required || total>=2;
          total+=n;p+=n;
        }
        return false;
      }
      while(p<end && --work>0){
        const op=b[p++];
        if(op===0x3b)return frames?{width,height,length:p-i,mime:'image/gif'}:null;
        if(op===0x21){
          if(p+2>end)return;
          const label=b[p++];
          if(label===0xf9){
            if(p+6>end || b[p]!==4 || b[p+5]!==0 || b[p+1]&224)return;
            p+=6;
          }else{
            if(label===0xff || label===1){
              if(b[p]!== (label===1?12:11))return;
              p+=b[p]+1;
            }else if(label!==0xfe)return;
            if(!blocks(false))return;
          }
        }else if(op===0x2c){
          if(p+9>end || ++frames>128 || frames*width*height>60000000)return;
          const w=u16(p+4),h=u16(p+6),flags=b[p+8];
          if(!w || !h || u16(p)+w>width || u16(p+2)+h>height || (flags&24))return;
          p+=9;
          if(flags&128)p+=3*(2<<(flags&7));
          else if(!gct)return;
          if(p>=end || b[p]<2 || b[p++]>8 || !blocks(true))return;
        }else return;
      }
    }
    function webp(i,end){
      if(i+20>end || tag(i)!==0x52494646 || tag(i+8)!==0x57454250)return;
      const length=u32(i+4)+8,stop=i+length;
      if(stop>end || length<26 || (length&1))return;
      function dimensions(key,p,n){
        if(key===0x5650384c){
          if(n<6 || b[p]!==0x2f || b[p+4]&224)return;
          const packed=u32(p+1);
          return [1+(packed&16383),1+((packed>>>14)&16383)];
        }
        if(key!==0x56503820 || n<=10 || (b[p]&1) || u24(p+3)!==0x2a019d || (u24(p)>>>5)>n-10)return;
        return [u16(p+6)&16383,u16(p+8)&16383];
      }
      let p=i+12,width=0,height=0,animated=false,anim=false,frames=0;
      while(p<stop && --work>0){
        if(p+8>stop)return;
        const key=tag(p),n=u32(p+4);p+=8;
        const next=p+n+(n&1);
        if(next>stop || ((n&1) && b[p+n]!==0))return;
        if(key===0x56503858){ // VP8X
          if(p!==i+20 || n!==10 || (b[p]&193) || u24(p+1))return;
          width=u24(p+4)+1;height=u24(p+7)+1;animated=!!(b[p]&2);
          if(!valid(width,height))return;
        }else if(key===0x56503820 || key===0x5650384c){
          const dim=dimensions(key,p,n);
          if(!dim || animated || frames || !valid(...dim) || (width && (dim[0]!==width || dim[1]!==height)))return;
          [width,height]=dim; frames++;
        }else if(key===0x414e494d){ // ANIM
          if(!animated || anim || n!==6)return;
          anim=true;
        }else if(key===0x414e4d46){ // ANMF
          if(!anim || n<24 || ++frames>128 || frames*width*height>60000000 || (b[p+15]&252))return;
          const w=u24(p+6)+1,h=u24(p+9)+1;
          if(u24(p)*2+w>width || u24(p+3)*2+h>height)return;
          let r=p+16;
          if(tag(r)===0x414c5048){const m=u32(r+4);r+=8+m+(m&1);}
          if(r+8>p+n)return;
          const m=u32(r+4);
          if(r+8+m+(m&1)!==p+n)return;
          const dim=dimensions(tag(r),r+8,m);
          if(!dim || dim[0]!==w || dim[1]!==h)return;
        }else if(!width || ![0x414c5048,0x49434350,0x45584946,0x584d5020].includes(key))return;
        p=next;
      }
      if(p===stop && frames)return {width,height,length,mime:'image/webp'};
    }
    function rle(i,end,file){
      const p=i+(file?14:0);
      if(p+40>end || (!file && i>=14 && u16(i-14)===0x4d42))return;
      const header=u32(p);
      if((file?![40,52,56,108,124].includes(header)||u32(i+6)!==0:header!==40) || u16(p+12)!==1)return;
      const width=u32(p+4),height=u32(p+8),bits=u16(p+14),comp=u32(p+16),size=u32(p+20);
      if(!valid(width,height) || !((bits===8 && comp===1)||(bits===4 && comp===2)) || size<4)return;
      const colors=u32(p+32)||1<<bits;
      if(colors>1<<bits || u32(p+36)>colors)return;
      const table=p+header, min=table+4*colors, start=file?i+u32(i+10):min;
      const stop=start+size, length=file?u32(i+2):stop-i;
      if(start<min || stop>i+length || i+length>end || (work-=colors)<0)return;
      for(let k=table+3;k<min;k+=4)if(b[k])return;
      let q=start,x=0,y=0,drawn=false;
      const color=(a,count)=>bits===8?a<colors:(a>>>4)<colors && (count===1 || (a&15)<colors);
      while(q+2<=stop && (work-=2)>0){
        const n=b[q++],a=b[q++];
        if(!n && a===1){ // End of bitmap, allowing DWORD padding.
          if(!drawn || stop-q>3)return;
          while(q<stop)if(b[q++])return;
          return {width,height,length,mime:'image/bmp',dib:!file,start};
        }
        if(y>=height)return;
        if(n){
          if(x+n>width || !color(a,n))return;
          x+=n;drawn=true;
        }else if(!a){x=0;y++;}
        else if(a===2){
          if(q+2>stop)return;
          x+=b[q++];y+=b[q++];
          if(x>width || y>=height)return;
        }else{
          const bytes=bits===8?a:Math.ceil(a/2);
          if(x+a>width || q+bytes+(bytes&1)>stop || (work-=bytes)<0)return;
          for(let k=0;k<bytes;k++)if(!color(b[q+k],a-k*2))return;
          x+=a;drawn=true;q+=bytes+(bytes&1);
        }
      }
    }
    for(let i=0;i+13<=b.length && work>0 && found.length<24 && space>0;i++){
      const c=b[i];
      if(c!==71 && c!==82 && c!==66 && c!==40)continue;
      const end=Math.min(b.length,i+32*MB);
      let m;
      if(c===71)m=gif(i,end);
      else if(c===82)m=webp(i,end);
      else if(c===66 && b[i+1]===77)m=rle(i,end,true);
      else if(c===40 && !b[i+1] && !b[i+2] && !b[i+3])m=rle(i,end,false);
      if(!m || m.length+(m.dib?14:0)>space || m.width*m.height>pixels)continue;
      const {width,height,length,mime}=m,parts=[];
      if(m.dib){
        const head=new DataView(new ArrayBuffer(14));
        head.setUint16(0,0x4d42,true);head.setUint32(2,14+length,true);
        head.setUint32(10,14+m.start-i,true);parts.push(head);
      }
      parts.push(b.subarray(i,i+length));
      const blob=new Blob(parts,{type:mime});
      found.push({offset:i,length,mime,width,height,blob});
      space-=blob.size;pixels-=width*height;i+=length-1;
    }
    return found;
  };
})();

;
// Conservative filename hints only. Never resolve a path or fetch a resource.
(function () {
  'use strict';
  const formats = new Set('jpg jpeg jpe jfif bmp dib png gif tif tiff webp pcx psd tga jp2 heic heif avif jxr'.split(' '));
  const edge = c => c === 0 || c === 9 || c === 10 || c === 13 || c === 34 || c === 60 || c === 62;
  const alpha = c => (c | 32) >= 97 && (c | 32) <= 122;
  const utf8 = new TextDecoder('utf-8', {fatal:true});
  const utf16 = new TextDecoder('utf-16le', {fatal:true});
  let sjis;
  try { sjis = new TextDecoder('shift_jis', {fatal:true}); } catch {}
  function decode(part, wide) {
    try { return (wide ? utf16 : utf8).decode(part); } catch {}
    if (!wide && sjis) try { return sjis.decode(part); } catch {}
    return '';
  }
  window.atdRefs = function atdRefs(b) {
    const found = new Map(), len = b.length;
    if (len < 5 || (b[0] === 77 && b[1] === 90)) return [];
    let candidates = 0;
    const limit = 32 * 1024 * 1024;
    function scan(lo, hi) {
      let boundary = lo;
      for (let dot = lo; dot < hi - 3 && found.size < 64 && candidates < 2048; dot++) {
        if (b[dot] !== 46) continue;
        const step = b[dot+1] === 0 ? 2 : 1;
        if (dot < step || !alpha(b[dot+step])) continue;
        const unit = step === 1 ? i => b[i] : i => b[i] | b[i+1] << 8;
        let end = dot + step, ext = '';
        while (end + step <= hi && ext.length < 4) {
          const c = unit(end);
          if (!alpha(c) && c !== 50) break;
          ext += String.fromCharCode(c | 32);
          end += step;
        }
        if (!formats.has(ext) || (end !== len && (end + step > hi || !edge(unit(end))))) continue;
        candidates++;
        // Search at most 1024 code units backward. Decode before splitting on
        // backslashes: 0x5c can be the second byte of a Shift_JIS character.
        let start = dot;
        for (; start - step >= boundary && dot - start < 1024 * step; start -= step) {
          const prev = unit(start - step);
          if (edge(prev)) break;
          if ((prev === 92 || prev === 47) && start >= boundary + 3*step &&
              unit(start - 2*step) === 58 && alpha(unit(start - 3*step))) {
            start -= 3*step;
            break;
          }
        }
        if (start === dot || dot - start >= 1024 * step || (lo && start - step < lo)) continue;
        const path = decode(b.subarray(start, end), step === 2);
        if (!path || /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\ufffd*?"<>|]/.test(path)
            || /:/.test(path.replace(/^[a-z]:[\\/]/i,'')) || /^[a-z]:\/\//i.test(path)) continue;
        const name = path.split(/[\\/]/).pop();
        if (!name || name.length > 255 || name.trim() !== name || !/[^.\s]/.test(name.slice(0, -ext.length - 1))
            || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])\./i.test(name)) continue;
        const key = name.normalize('NFC').toLowerCase();
        if (!found.has(key)) found.set(key, name);
        boundary = end + step;
      }
    }
    if (len <= 2 * limit) scan(0, len);
    else { scan(0, limit); scan(len - limit, len); }
    return [...found.values()];
  };
})();

;
// Secondary search for previously empty ATD results. Local, inert data only.
// No path is opened. No part of the original is modified or interpreted as program code.
(()=>{
 'use strict';
 const MB=1048576;
 const pause=()=>new Promise(done=>setTimeout(done,0));
 const head=(b,...sig)=>sig.every((v,i)=>b[i]===v);
 const blocked=b=>head(b,77,90)||head(b,76,0,0,0,1,20)||head(b,127,69,76,70);
 const isCFB=b=>head(b,208,207,17,224,161,177,26,225);
 const isZIP=b=>head(b,80,75,3,4);
 // A non-final push only sets ended on a complete stream with a valid trailer or an error.
 // Budget attempted output, even when the stream subsequently fails its checksum.
 function unpack(bytes,offset,budget){
  const input=bytes.subarray(offset,Math.min(offset+16*MB,bytes.length));
  const inflate=new window.pako.Inflate({chunkSize:32768});
  const parts=[];let size=0;
  inflate.onData=chunk=>{
   budget.left-=chunk.length;size+=chunk.length;
   if(size>16*MB||budget.left<0){budget.limited=true;throw Error()}
   parts.push(chunk)
  };
  if(!inflate.push(input,false)||inflate.err||!inflate.ended||size<4)return null;
  const used=inflate.strm.next_in;
  if(used<8||used>input.length)return null;
  const out=new Uint8Array(size);
  let p=0;for(const chunk of parts){out.set(chunk,p);p+=chunk.length}
  return {out,used}
 }
 // Embedded ZIP with a prefix or suffix. Use the end record to identify its exact span.
 function embeddedZip(b,end){
  if(end+22>b.length)return;
  const view=new DataView(b.buffer,b.byteOffset,b.byteLength);
  const n=end+22+view.getUint16(end+20,true);
  const start=end-view.getUint32(end+12,true)-view.getUint32(end+16,true);
  if(n>b.length||start<0||start===0&&n===b.length||n-start>16*MB||!isZIP(b.subarray(start)))return;
  return {out:b.subarray(start,n),start}
 }
 window.analyzeUndetectedATD=async function(data,result,aborted=()=>false){
  const {messages,images,warnings}=result;
  const diag=result.secondary={compressed:0,nested:0,refs:[],form:'unknown',limited:false};
  const budget={left:32*MB,limited:false,images:32*MB,pixels:60000000};
  let tries=0,picTries=0,scans=0,words=0;
  const seen=new Set(),names=new Set();
  function offerText(text,source){
   const key=text.trim().replace(/[\s　]+/g,' ');
   if(!key||seen.has(key)||messages.length>=48||words+text.length>262144)return;
   seen.add(key);words+=text.length;messages.push({text,source,uncertain:true})
  }
  function offerImage(item){
   const pixels=(item.width||0)*(item.height||0);
   if(images.length>=24||item.blob.size>budget.images||pixels>budget.pixels){budget.limited=true;return}
   images.push(item);budget.images-=item.blob.size;budget.pixels-=pixels
  }
  async function more(b,source,ordinary=false){
   if(!b?.length||blocked(b)||aborted())return;
   if(ordinary){
    const found=await HagakiRecovery.recover(b,'part.bin',aborted);
    for(const img of found.images)offerImage({...img,source:source+' ・ '+img.source});
    for(const msg of found.messages)if(!msg.uncertain||/[賀年春夏祝願見舞礼慶]/.test(msg.text))offerText(msg.text,source+' ・ '+msg.source);
    if(found.direct)return
   }
   try{
    for(const m of window.atdExtraPics(b)){
     if(aborted())return;
     if(++picTries>36||!budget.images||m.blob.size>budget.images||m.width*m.height>budget.pixels){budget.limited=true;break}
     let bm;
     try{
      bm=await createImageBitmap(m.blob);
      if(!bm.width||bm.width!==m.width||bm.height!==m.height||bm.width*bm.height>40000000)continue;
      offerImage({blob:m.blob,offset:m.offset,length:m.length,width:bm.width,height:bm.height,ext:m.mime.slice(6),source:source+' ・ 位置 '+m.offset,dib:m.mime==='image/bmp'&&b[m.offset]!==66})
     }catch{}finally{bm?.close()}
    }
   }catch{budget.limited=true}
   if(aborted())return;
   for(let at=0;at<b.length;at+=4*MB){
    const part=b.subarray(at,at+4*MB+256);
    if(at){await pause();if(aborted())return}
    try{
     for(const t of window.atdPhrases(part))offerText(t.text,source+' ・ '+t.encoding+' ・ 位置 '+(at+t.offset))
    }catch{budget.limited=true}
    try{if(names.size<40)for(const s of window.atdRefs(part))if(names.size<40)names.add(s)}catch{budget.limited=true}
   }
  }
  try{
   diag.form=isCFB(data)?'compound':isZIP(data)?'zip':data.length<16?'tiny':data.every(x=>x===0)?'zero':'unknown';
   if(diag.form!=='zero'){
    if(isCFB(data)){
     const parts=compoundParts(data)?.files||[];
     for(const e of parts.slice(0,64)){
      if(aborted())return;
      await more(e.bytes,'複合ファイル内')
     }
    }else await more(data,'原稿内');
    for(let i=0;i+8<data.length&&!aborted();i++){
     if(i&&!(i%4194304)){await pause();if(aborted())return}
     if(budget.left<=0||scans>=16){budget.limited=true;break}
     const a=data[i],c=data[i+1];
     if(a===80&&c===75&&data[i+2]===5&&data[i+3]===6){
      const z=embeddedZip(data,i);
      if(z&&z.out.length<=budget.left&&diag.nested<2){
       budget.left-=z.out.length;scans++;diag.nested++;await more(z.out,'埋め込み ZIP ・ 位置 '+z.start,true)
      }
     }
     if(a===208&&c===207&&i>0&&data.length-i<=16*MB&&data.length-i<=budget.left&&diag.nested<2&&isCFB(data.subarray(i))){
      const q=data.subarray(i);budget.left-=q.length;diag.nested++;scans++;
      await more(q,'埋め込み複合ファイル ・ 位置 '+i,true)
     }
     if(!((a===120&&(c===1||c===94||c===156||c===218)&&(data[i+2]&6)!==6)||(a===31&&c===139&&data[i+2]===8&&data[i+3]===0)))continue;
     if(++tries>96){budget.limited=true;break}
     let block;
     try{block=unpack(data,i,budget)}catch{continue}
     if(!block)continue;
     diag.compressed++;scans++;
     if(!blocked(block.out))await more(block.out,'展開した部品 ・ 位置 '+i,true);
     i+=block.used-1
    }
   }
  }catch{budget.limited=true}
  diag.refs=Array.from(names);diag.limited=budget.limited;
  if(images.length||messages.length){
   result.format='裏面の追加解析';
   warnings.unshift('追加で見つかった候補です。元のデザインや配置は復元していません。宛名職人の表示と照合してください。')
  }
  if(diag.refs.length)warnings.push('参照画像らしい名前を '+diag.refs.length+' 件検出しました。別ファイルの可能性があります。');
  if(diag.limited)warnings.push('追加解析の処理上限などにより、すべての部品は確認できていません。')
 }
})();

;
// In-memory handoff of inert ATD material. No file paths or resource names are returned.
(()=>{
 'use strict';
 const maxBytes=64*1024*1024;
 const formats=new Map([['image/jpeg','JPEG'],['image/png','PNG'],['image/bmp','BMP'],['image/gif','GIF'],['image/webp','WebP']]);
 const empty=note=>({images:[],messages:[],note});
 window.oldHagaki=async file=>{
  if(!file||typeof file.name!=='string'||!/\.atd$/i.test(file.name))return empty('宛名職人の裏面原稿（.atd）を選んでください。');
  if(!Number.isSafeInteger(file.size)||file.size<=0)return empty('空のファイルです。コピー元を確認してください。');
  if(file.size>maxBytes)return empty('64 MiB を超える原稿は読み込めません。宛名職人で裏面を画像として書き出してください。');
  try{
   const data=new Uint8Array(await file.arrayBuffer());
   if(data.length!==file.size)throw Error();
   const starts=(...h)=>h.every((b,i)=>data[i]===b);
   if(starts(77,90)||starts(76,0,0,0,1,20)||starts(127,69,76,70))return empty('実行ファイルやショートカットは読み込めません。');
   const r=await window.HagakiRecovery.recover(data,'original.atd');
   const images=[],messages=[],notes=[],seen=new Set();
   for(const item of r.images){
    const type=formats.get(item.blob.type);
    if(!type||item.noPreview||!item.width||!item.height)continue;
    if(images.length===16){notes.push('画像は先頭 16 点まで表示しています。');break}
    images.push({blob:item.blob,label:'画像 '+(images.length+1)+'　'+type+'　'+item.width+' × '+item.height+' px'})
   }
   let uncertain=false;
   for(const item of r.messages){
    const text=item.text.replace(/\r\n?/g,'\n').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g,'').trim();
    if(!text||/<[\/!?a-z]/i.test(text)||seen.has(text))continue;
    if(messages.length===80){notes.push('文面は先頭 80 件まで表示しています。');break}
    seen.add(text);
    const fragment=item.uncertain||!!r.secondary;
    if(fragment)uncertain=true;
    messages.push({text,label:(fragment?'文字の断片 ':'文面 ')+(messages.length+1)+'　'+text.replace(/\s+/g,' ').slice(0,23).replace(/[\ud800-\udbff]$/,'')+(text.length>23?'…':'')})
   }
   if(!images.length&&!messages.length){
    notes.push('読み取れる画像や文面が見つかりませんでした。宛名職人で原稿を開き、画像として保存できるか確認してください。')
   }else{
    notes.push('画像や文面を個別に使えます。元の配置や書式は再現されません。');
    if(uncertain)notes.push('文字の断片は誤読や欠落がないか確認してください。')
   }
   if(r.secondary?.refs?.length)notes.push('画像は原稿とは別に保存されている可能性があります。');
   if(r.secondary?.limited||r.warnings.some(s=>/上限|除外/.test(s)))notes.push('一部の素材は確認できませんでした。');
   return {images,messages,note:notes.join('')}
  }catch{return empty('原稿を読み取れませんでした。USB の接続や元のファイルを確認してください。')}
 };
})();

;
/* Offline address-book CSV. Selection and review actions have no corresponding file fields. */
(function(root){
  'use strict';
  const columns=['氏名','敬称','郵便番号','住所1','住所2','会社名','部署名','連名1','連名2','グループ','出典','確認メモ'];
  const order=['name','honor','zip','addr','addr2','company','dept','joint',null,'group','source','note'];
  const keys=['name','company','dept','honor','joint','zip','addr','addr2','group','source','note'];
  const max=3000,fileMax=32*1024*1024,encoder=new TextEncoder();
  const fail=message=>{throw new Error(message);};
  const checkCount=n=>{if(n>max)fail('一度に扱える宛先は 3,000 件までです。住所録を分割してください。');};
  const checkSize=n=>{if(n>fileMax)fail('住所録が 32 MB を超えています。分割してから読み書きしてください。');};
  const checkCell=s=>{
    if(s.length>262144)fail('長すぎる項目があります。メモや住所の長さを確認してください。');
    if(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(s))fail('使用できない制御文字が含まれています。項目を確認してください。');
    return s;
  };
  // Prefix dangerous cells and literal leading apostrophes. Escaping is reversible for our own format.
  const guarded=s=>s.startsWith("'")||/^[\t\r\n]|^[\s\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]*[=@+\-]/u.test(s.normalize('NFKC'));
  const quote=s=>'"'+(guarded(s)?"'":"")+s.replaceAll('"','""')+'"';
  const unguard=s=>s.startsWith("'")&&guarded(s.slice(1))?s.slice(1):s;
  const first=columns.map(quote).join(',')+'\r\n';
  const prefix=encoder.encode('\ufeff'+first);
  const record=obj=>Object.fromEntries(keys.map(k=>[k,String(obj[k]??'')]));
  const norm=s=>s.normalize('NFKC').toLowerCase().replace(/[\s:・._\-()【】\[\]]/g,'');
  function encode(rows){
    if(!Array.isArray(rows))fail('住所録の一覧を指定してください。');
    checkCount(rows.length);
    const lines=['\ufeff'+first];
    let length=prefix.length;
    for(const row of rows){
      const line=order.map(k=>quote(checkCell(k===null?'':String(row?.[k]??'')))).join(',')+'\r\n';
      length+=encoder.encode(line).length;checkSize(length);
      lines.push(line);
    }
    return lines.join('');
  }
  function ownRow(cells){
    const obj={};
    order.forEach((k,i)=>{if(k)obj[k]=unguard(cells[i]);});
    if(cells[8])obj.joint=[obj.joint,unguard(cells[8])].filter(Boolean).join('　');
    return record(obj);
  }
  // The general importer trims empty rows and normalizes line endings. For an exact export,
  // parse its always-quoted fields directly to retain blank drafts and CR/LF inside notes.
  function canonical(b){
    if(b.length<prefix.length||!prefix.every((v,i)=>b[i]===v))return null;
    let raw;
    try{raw=new TextDecoder('utf-8',{fatal:true}).decode(b);}
    catch{fail('保存した住所録の文字コードを確認してください。UTF-8 の CSV を選び直してください。');}
    let pos=first.length;
    const records=[];
    while(pos<raw.length){
      checkCount(records.length+1);
      const row=[];
      for(let i=0;i<order.length;i++){
        if(raw[pos++]!=='"')return null;
        const begin=pos;
        for(;;){
          const j=raw.indexOf('"',pos);
          if(j<0)return null;
          pos=j+1;
          if(raw[pos]!=='"')break;
          pos++;
        }
        row.push(checkCell(raw.slice(begin,pos-1).replaceAll('""','"')));
        if(i<order.length-1&&raw[pos++]!==',')return null;
      }
      if(pos<raw.length){
        if(!raw.startsWith('\r\n',pos))return null;
        pos+=2;
      }
      records.push(ownRow(row));
    }
    return records;
  }

  function decode(bytes){
    const b=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes);
    checkSize(b.length);
    const own=canonical(b);
    if(own!==null)return own;
    const book=root.BookCSV,table=book.read(b);
    const rows=table.rows,headers=rows[0],labels=headers.map(norm);
    if(labels.some(h=>/検出した文字|宛名候補|宛先候補|近くの行|同じ行の宛名|手掛かり|手がかり|未確認|検出位置|元の位置/.test(h))){
      fail('これは未確認の候補一覧です。氏名と住所を照合し、「確認済みの住所録を保存」で出力した CSV を選んでください。');
    }
    checkCount(rows.length-1);
    if(table.warnings.length)fail('列数のずれ、または文字化けがあります。元の住所録と区切り文字を確認してください。');
    if(labels.length===columns.length&&columns.every((s,i)=>norm(s)===labels[i]))return rows.slice(1).map(ownRow);
    const map=book.guess(headers);
    const personal=map.name>=0||(map.last>=0&&map.first>=0);
    const parts=[map.addr,map.addr2,map.addr3].filter(i=>i>=0).map(i=>labels[i]);
    const base=parts.some(h=>/(?:住所(?:地)?|所在地|宛所|address|street)1?$/.test(h))||
      (parts.some(h=>/市区町村|市町村|市区郡|市郡区|city/.test(h))&&parts.some(h=>/町域|町名|丁目|番地|地番|streetaddress/.test(h)));
    if((!personal&&map.company<0)||!base||(labels[map.name]==='名称'&&map.company<0&&map.honor<0)){
      fail('住所録の見出しを確認してください。先頭行に「氏名」（または「姓」と「名」、会社宛は「会社名」）と「住所」が必要です。');
    }
    const ambiguous=()=>fail('氏名や住所などの列を一つに決められません。自宅と勤務先を分け、見出しの重複や住所の区切りを確認してください。');
    if(map.warnings.length||((map.last>=0||map.first>=0)&&(map.name>=0||map.last<0||map.first<0)))ambiguous();
    const mapped=new Set(Object.values(map));
    if(labels.some((h,i)=>!mapped.has(i)&&/^(?:自宅|勤務先|会社|宛先|送付先)?(?:住所[0-9]+|郵便番号[0-9]*|連名[0-9]+|建物名|番地|市区町村|都道府県)$/.test(h)))ambiguous();
    const extra=re=>{
      const matches=labels.map((h,i)=>re.test(h)?i:-1).filter(i=>i>=0);
      if(matches.length>1)ambiguous();
      return matches[0]??-1;
    };
    const group=extra(/^(?:グループ|グループ名|group)$/),source=extra(/^(?:出典|source)$/),note=extra(/^(?:確認メモ|メモ|note)$/);
    if(rows.length===1)fail('見出しの下に宛先がありません。データのある住所録を選んでください。');
    const data=book.convert(rows,map);
    if(data.length!==rows.length-1||data.warnings.length)fail('宛名や住所が読み取れない行があります。列の位置と空欄を確認してください。');
    if(!data.some(x=>(x.name||x.company)&&(x.addr||x.addr2)))fail('同じ行に氏名または会社名と住所が入った宛先がありません。');
    return data.map((x,i)=>{
      const row=rows[i+1];
      return record({...x,joint:[x.joint,x.joint2].filter(Boolean).join('　'),group:row[group],source:row[source],note:row[note]});
    });
  }
  root.PostCSV=Object.freeze({encode,decode});
})(typeof window==='undefined'?globalThis:window);

;
// Import only the addressee columns of a local estimate export. No joins or lookups.
(function(root){
  'use strict';
  const fail=message=>{throw new Error(message);};
  const formatError='見積 CSV を確認してください。UTF-8 または Shift_JIS のカンマ区切り・タブ区切りで保存してください。';
  const normalized=s=>s.normalize('NFKC').trim();
  function textOf(bytes){
    if(!(bytes instanceof Uint8Array||bytes instanceof ArrayBuffer))fail(formatError);
    const b=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes);
    if(!b.length)fail('見積 CSV が空です。');
    if(b.byteLength>16*1024*1024)fail('16 MB を超える見積 CSV は分割してください。');
    const decode=label=>new TextDecoder(label,{fatal:true}).decode(b);
    try{
      if(b[0]===255&&b[1]===254)return decode('utf-16le');
      if(b[0]===254&&b[1]===255)return decode('utf-16be');
      if(b[0]===239&&b[1]===187&&b[2]===191)return decode('utf-8');
      try{return decode('utf-8');}catch{return decode('shift_jis');}
    }catch{fail(formatError);}
  }
  function table(bytes){
    const text=textOf(bytes).replace(/\r\n?/g,'\n');
    const sep=/^sep=([,\t])\n/i.exec(text);
    const records=[];
    let at=sep?sep[0].length:0,number=sep?2:1,line=number,quoted=false;
    let delimiter=sep?.[1]||'';
    // Prepend the physical record start line. This also lets BookCSV validate
    // single-column exports and retain records where the customer field is empty.
    for(let i=at;i<=text.length;i++){
      const c=text[i];
      if(c==='"'){
        if(quoted&&text[i+1]==='"')i++;
        else quoted=!quoted;
      }else if(!quoted&&!records.length&&(c===','||c==='\t')){
        if(delimiter&&delimiter!==c)fail(formatError);
        delimiter=c;
      }else if(c==='\n'||i===text.length){
        if(!quoted){
          if(i>at){
            if(records.length>=3001)fail('一度に取り込める見積は 3,000 件までです。CSV を分割してください。');
            if(!delimiter)delimiter=',';
            records.push(String(number)+delimiter+text.slice(at,i));
          }
          at=i+1;number=line+1;
        }
        line++;
      }
    }
    if(quoted)fail('見積 CSV に閉じていない引用符があります。');
    if(records.length<2)fail('見積先の見出しとデータがある CSV を選んでください。');
    const data=new TextEncoder().encode(records.join('\n'));
    let parsed;
    try{parsed=root.BookCSV.read(data,'utf-8',delimiter);}catch{fail(formatError);}
    if(parsed.rows.length!==records.length||parsed.warnings.length)fail('見積 CSV に列数のずれまたは文字化けがあります。元の表を確認してください。');
    return parsed.rows;
  }
  const clean=s=>/^(?:null|\(null\)|\\N)$/i.test(s.trim())?'':s.trim();
  const unsafe=s=>s.length>256||/[\x00-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff\ufffd<>]/.test(s)||
    /^[\s'"]*[=@+\-]/.test(s.normalize('NFKC'));
  function read(bytes){
    const rows=table(bytes);
    const headers=rows[0].map(s=>normalized(s).toLowerCase().replace(/\s+/g,''));
    const column=re=>{
      const hits=[];
      headers.forEach((h,i)=>{if(i&&re.test(h))hits.push(i);});
      if(hits.length>1)fail('顧客名または敬称の列が複数あります。使う列を 1 列ずつに絞ってください。');
      return hits[0];
    };
    const customer=column(/^(?:customer_name|顧客名|取引先名|得意先名|お客様名)$/);
    const suffix=column(/^(?:customer_honorific|(?:顧客|取引先|得意先|お客様)?敬称)$/);
    if(customer===undefined)fail('見積 CSV の先頭行に「customer_name」「顧客名」「取引先名」のいずれかが必要です。');
    return rows.slice(1).map(row=>{
      const source='見積CSV　'+row[0]+' 行目';
      const raw=row[customer],rawHonor=row[suffix]??'';
      if(unsafe(raw)||unsafe(rawHonor))fail(source+' の顧客名または敬称に改行・数式などが含まれています。');
      let label=clean(raw),honor=normalized(clean(rawHonor));
      if(/^(?:なし|無し|敬称なし|不要)$/.test(honor))honor='';
      if(honor&&!/^(?:御中|様|さま|殿|先生|各位|御一同様|行|宛)$/.test(honor))fail(source+' の敬称を確認してください。');
      const embedded=/(御一同様|御中|様|さま|殿|先生|各位)$/.exec(label);
      if(embedded){
        if(honor&&honor!==embedded[1])fail(source+' の顧客名と敬称が一致しません。');
        honor=embedded[1];
        do{label=label.slice(0,-honor.length).trimEnd();}while(label.endsWith(honor));
        if(/(?:御中|様|さま|殿|先生|各位)$/.test(label))fail(source+' の敬称が重複しています。');
      }
      label=clean(label);
      if(!label||!/[\p{L}]/u.test(label))fail(source+' の顧客名が空欄か、宛名として判別できません。');
      return honor==='御中'?{company:label,name:'',honor,source}:{company:'',name:label,honor,source};
    });
  }
  root.EstimateImport=Object.freeze({read});
})(typeof window==='undefined'?globalThis:window);

;
// Japanese postcard front. All coordinates and type sizes are in millimetres.
(() => {
  'use strict';
  const number = x => +x.toFixed(4);
  const offset = x => Number.isFinite(+x) ? number(+x) : 0;
  const clean = x => String(x ?? '').replace(/[\r\n\t]+/g,' ')
    .replace(/[\x00-\x1f\x7f\ufffe\uffff\ud800-\udfff]/gu,'').trim();
  const escape = s => s.replace(/[&<>"']/g,c =>
    ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
  const mincho = "'Yu Mincho','YuMincho','Hiragino Mincho ProN','MS Mincho','Noto Serif CJK JP','Noto Serif JP',serif";
  const sans = "Arial,'Yu Gothic','Noto Sans CJK JP',sans-serif";
  // Japan Post regular mail, measured from the inner left edge of the first
  // frame (44.3). The frame between the two groups has extra room for a dash.
  const toX = [47.15,54.15,61.15,68.75,75.55,82.35,89.15];
  const fromX = [6,10,14,19,23,27,31];
  const toY = 16, fromY = 139;
  function guides() {
    const frame = (x,y,w,h,stroke) => '<rect x="'+number(x-(w+stroke)/2)+'" y="'+number(y-(h+stroke)/2)+
      '" width="'+number(w+stroke)+'" height="'+number(h+stroke)+'" stroke-width="'+stroke+'"/>';
    return '<g fill="#ce4436" text-anchor="middle" font-family="'+sans+'">'+
      '<text x="50.35" y="7.45" font-size="2.8" letter-spacing=".7">郵便はがき</text>'+
      '<text x="16.65" y="19.9" font-size="2.45" letter-spacing=".8">切手</text>'+
      '<g stroke="#ce4436" fill="none">'+
      '<rect x="6.8" y="7.2" width="18.9" height="23.5" stroke-width=".2" stroke-dasharray="1 .65"/>'+
      toX.map((x,i)=>frame(x,toY,5.7,8,i<3?.45:.25)).join('')+
      '<path d="M64.3 16H65.8" stroke-width=".46"/>'+
      fromX.map(x=>frame(x,fromY,3.45,5.25,.16)).join('')+
      '<path d="M15.85 139H17.15" stroke-width=".2"/></g></g>';
  }
  function zip(value,centers,y,size) {
    const digits = clean(value).normalize('NFKC').replace(/[〒\s\-ー−‐‑―–—]/g,'');
    if(!/^\d{7}$/.test(digits)) return '';
    return '<g fill="#101010" font-family="'+sans+'" font-size="'+size+'" text-anchor="middle">'+
      centers.map((x,i)=>'<text x="'+x+'" y="'+number(y+size*.355)+'">'+digits[i]+'</text>').join('')+'</g>';
  }
  function named(name,honor) {
    // Never replace a manually entered suffix. Blank honor is intentional.
    if(!name || !honor || name.endsWith(honor) ||
      /(?:様|さま|さん|御中|殿|先生|ご一同|各位|君|くん|ちゃん|\s行|\s宛)$/.test(name)) return name;
    return name+'　'+honor;
  }
  function fields(src) {
    const {zip,addr,addr2,company,dept,name,honor,joint} = src || {};
    const people = [clean(name),clean(joint)].filter(Boolean);
    const org = [clean(company),clean(dept)].filter(Boolean);
    if(!people.length && org.length) people.push(org.pop());
    return {zip,addresses:[clean(addr),clean(addr2)].filter(Boolean),org,
      names:people.map(person=>named(person,clean(honor)))};
  }
  // Keep Japanese punctuation and prolonged sound marks under the font's
  // vertical shaping rules. Latin letters and house numbers stay upright.
  function typeset(s,vertical) {
    if(!vertical) return escape(s);
    return s.split(/([a-zA-Z0-9]+)/).map((part,i)=>i%2 ?
      '<tspan style="text-orientation:upright">'+part+'</tspan>' : escape(part)).join('');
  }
  function units(s,vertical) {
    let count = 0;
    for(const c of s) {
      if(/[\u0300-\u036f\u3099\u309a\ufe00-\ufe0f\u{e0100}-\u{e01ef}]/u.test(c)) continue;
      count += c===' ' ? .45 : vertical ? 1 :
        /[\x21-\x7e\uff61-\uff9f]/.test(c) ? .56 : 1;
    }
    return Math.max(.5,count);
  }
  // On either layout, keep phone digits together just above the return ZIP.
  function phoneLine(value) {
    const phone = clean(value).normalize('NFKC');
    if(!phone) return '';
    const label = /^(?:tel|電話|☎)/i.test(phone) ? phone : 'TEL '+phone;
    const count = units(label,false);
    const size = Math.min(3.05,32/count);
    return '<text x="5.5" y="132" font-family="'+sans+'" font-size="'+number(size)+
      '" textLength="'+number(size*count)+'" lengthAdjust="spacingAndGlyphs" dominant-baseline="central">'+
      escape(label)+'</text>';
  }
  function layout(vertical,phone) {
    let out = '';
    // Older Windows address books often use half-width kana. Compose their
    // voicing marks and use upright Japanese glyphs in vertical composition.
    const compose = s => vertical ? s.replace(/[\uff66-\uff9f]+/g,k=>k.normalize('NFKC')) : s;
    // The assigned interval is a hard limit even with a fallback typeface.
    // textLength fixes the extent, while font-size still controls the weight.
    function line(s,x,y,size,length,tracking) {
      out += '<text x="'+number(x)+'" y="'+number(y)+'" font-size="'+number(size)+
        '" letter-spacing="'+number(size*tracking)+'" textLength="'+number(length)+
        '" lengthAdjust="spacingAndGlyphs" dominant-baseline="central"'+
        (vertical?' writing-mode="vertical-rl"':'')+'>'+typeset(s,vertical)+'</text>';
    }
    function place(s,x,y,max,size,tracking=.045) {
      s = compose(s);
      const count = units(s,vertical)*(1+tracking);
      line(s,x,y,Math.min(size,max/count),Math.min(size*count,max),tracking);
    }
    // Paired names share a size and end on the same baseline (honorific).
    function names(list,x,y,max,size,gap,sender) {
      if(!list.length) return;
      list = list.map(compose);
      const tracking = sender ? .075 : .135;
      const counts = list.map(s=>units(s,vertical)*(1+tracking));
      const longest = Math.max(...counts);
      size = Math.min(size,max/longest);
      const end = (vertical?y:x)+(sender?(vertical?0:longest*size):longest*size/2);
      list.forEach((s,i)=>{
        const len = counts[i]*size;
        const d = (i-(list.length-1)/2)*gap;
        line(s,vertical?x-d:end-len,vertical?end-len:y+d,size,len,tracking);
      });
    }
    function recipient(r) {
      if(vertical) {
        r.addresses.forEach((s,i)=>place(s,90-i*7.3,29+i*6,98-i*6,i?4.3:4.85));
        r.org.forEach((s,i)=>place(s,73-i*6.6,37+i*7,82-i*7,i?3.95:4.6,.075));
        names(r.names,50.8,78,89,8.1,12.3,false);
      } else {
        r.addresses.forEach((s,i)=>place(s,10+i*5,38+i*7,81-i*5,i?4.1:4.65));
        r.org.forEach((s,i)=>place(s,14+i*5,55+i*6.6,77-i*5,i?3.85:4.35,.06));
        names(r.names,50,r.org.length?80:75,82,7.8,12,false);
      }
    }
    function sender(r) {
      if(vertical) {
        r.addresses.forEach((s,i)=>place(s,30.9-i*4.6,75+i*5,55-i*5,i?2.8:3.1));
        r.org.forEach((s,i)=>place(s,21.7-i*4.4,83+i*4,47-i*4,i?2.65:2.95));
        names(r.names,14.3-2.55*r.org.length+(r.names.length>1&&r.org.length>1?1.8:0),130,45,r.names.length>1?3.6:3.85,5.75,true);
      } else {
        // Stack only populated lines, ending immediately above the return ZIP.
        const head = r.addresses.concat(r.org);
        const last = r.names.length===2?122.4:128.3;
        head.forEach((s,i)=>place(s,6,last-5.55-(head.length-i-1)*4.55,65,2.9));
        names(r.names,6,128.3-(r.names.length===2?2.95:0),65,3.75,5.9,true);
      }
    }
    return (r,s)=>{
      recipient(r);
      if(phone) out += '<g transform="translate(0 -2)">';
      sender(s);
      if(phone) out += '</g>'+phone;
      return out;
    };
  }
  window.drawFront = function(record,sender,options={}) {
    const r=fields(record), s=fields(sender);
    return '<svg xmlns="http://www.w3.org/2000/svg" lang="ja" xml:lang="ja" width="100mm" height="148mm" viewBox="0 0 100 148">'+
      (options.guides?guides():'')+
      '<g transform="translate('+offset(options.dx)+' '+offset(options.dy)+')">'+
      zip(r.zip,toX,toY,5.65)+zip(s.zip,fromX,fromY,3.55)+
      '<g fill="#141414" font-family="'+mincho+'" xml:space="preserve">'+
      layout(options.vertical!==false,phoneLine(sender?.phone))(r,s)+'</g></g></svg>';
  };
})();

;
// New Year 2027. Transparent ornament, in a 100 by 36 coordinate space.
(() => {
  'use strict';
  const red='#d9412b', cinnabar='#b63323', gold='#c49a47', light='#eed69a';
  const spruce='#265a4b', jade='#457861', amber='#985e25', ink='#473227';
  const white='#fffef5', ivory='#fff5da', wool='#edd9a7';
  const p=(d,f,s='none',w=.25)=>'<path d="'+d+'" fill="'+f+'" stroke="'+s+'" stroke-width="'+w+'"/>';
  const line=(d,c,w=.25)=>p(d,'none',c,w);
  const dot=(x,y,r,c)=>'<circle cx="'+x+'" cy="'+y+'" r="'+r+'" fill="'+c+'"/>';
  const at=(x,y,k,a,body)=>'<g transform="translate('+x+' '+y+') rotate('+a+') scale('+k+')">'+body+'</g>';
  const radial=(num,step,offset,part)=>Array.from({length:num},(_,i)=>at(0,0,1,i*step+offset,part)).join('');
  function plum(x,y,k,a,c) {
    const petal=p('M0 0C-2.3-.69-1.76-3.28 0-3.23C1.76-3.28 2.3-.69 0 0Z',c);
    const stamen=line('M0 0V-1.38',light,.1)+dot(0,-1.43,.17,'#ffd875');
    return at(x,y,k,a,radial(5,72,0,petal)+radial(10,36,0,stamen)+dot(0,0,.43,gold));
  }
  function pine(x,y,k,a,c) {
    const fan=p('M-6 0Q-6.2-3.15-3.38-3.29Q-2.8-5.83 0-5.83Q2.8-5.83 3.38-3.29Q6.2-3.15 6 0Z',c);
    const needles=line('M0 0L-4.75-1.87M0 0L-3.15-2.5M0 0L-2.24-4.01M0 0L-1.1-4.87M0 0V-5.16M0 0L1.1-4.87M0 0L2.24-4.01M0 0L3.15-2.5M0 0L4.75-1.87','#e2c681',.145);
    return at(x,y,k,a,fan+needles);
  }
  function haze(x,y,k) {
    return at(x,y,k,0,p('M0 0H9.1a.52.52 0 0 0 0-1.04H6a.56.56 0 0 1 0-1.12h8.3a.61.61 0 0 1 0 1.22h-1.1a.47.47 0 0 0 0 .94h8.9a.56.56 0 0 1 0 1.12H7.2a.5.5 0 0 0 0 1h4.1a.5.5 0 0 1 0 1H3.2a.5.5 0 0 1 0-1h1a.5.5 0 0 0 0-1H0A.56.56 0 0 1 0 0Z',light));
  }
  function landscape() {
    return dot(42.6,14.75,12.35,'#e14a30')+
      haze(17.5,10.5,.94)+haze(58.6,8.65,.88)+haze(68.25,25.8,1.06)+
      line('M6.2 24.55H32.6M10.6 26.25H16M75.7 10.3H90.15M82 8.7H87.3M27.3 31.95H73.2M34.3 33.1H53.4',gold,.24)+
      line('M24.9 31.95H26M75 31.95H77.8M91.95 10.3H93.3M70.7 33.1H63.7',gold,.22)+
      [[11,14.55,.43],[17,7,.41],[25,5.3,.6],[27.7,6.3,.28],[34,3.5,.34],[57,4.7,.45],[60.1,3.7,.26],[67.3,12.3,.36],[81.5,5.7,.48],[90.1,14.2,.4],[92.5,23.8,.29],[85,30.6,.45],[19.4,30.6,.43],[22.3,29.6,.26]].map(
        ([x,y,k])=>at(x,y,k,17,p('M-1-1H1V1H-1Z',gold))).join('');
  }
  function blossoms() {
    return p('M7.5 29.1Q12.3 25.4 15.9 22.9L17.5 18.7L16.1 14L18 18.65L17 22.42L23.45 19.7L27.2 14.6L24.2 19.57L29.75 18.75L23 20.65L17.1 23.6L12.8 26.05L11.3 28.15Z','#805030')+
      line('M20 21.6L22 17.3L21.9 15.65M24.5 20.3L27.2 21.2L29.5 21.05M13.5 25L12.15 21.4',amber,.28)+
      dot(16.1,13.95,.65,cinnabar)+dot(27.25,14.7,.84,red)+dot(29.5,21.1,.62,red)+
      dot(12.2,21.1,.66,red)+dot(21.95,15.56,.57,cinnabar)+
      plum(17.35,19.15,1.06,14,red)+plum(24.28,19.8,.74,-11,'#ec8568')+
      plum(14.05,24.55,.64,30,'#efa084')+plum(20.7,23.1,.87,25,cinnabar)+
      plum(27.3,26.6,.54,3,red);
  }
  function branches() {
    return p('M88.6 30.7Q84 27.2 79.2 25.7L77.4 21.9L80.2 25.25L83.1 25.9L81.75 21L79.4 19.3L76.3 15.55L80.5 19.07L81.7 19.35L80.65 16.7L83.03 20.8L87.5 18.5L83.45 21.3L85.15 26.3L90.2 30.1Z','#87552e')+
      pine(77.6,17.35,.96,-7,jade)+pine(84.25,20.5,.82,15,spruce)+
      pine(73.35,23.25,1.25,-12,spruce)+pine(82.35,26.85,.67,9,jade)+
      plum(74.2,26.45,.82,-14,red)+plum(78.2,28,.46,18,'#ec8568');
  }
  function ram() {
    return (
      // Back legs and tail.
      p('M44.1 24.1L44.8 30.3L47 30.5L48.2 24.1ZM58.9 23.1L59.6 30.6H62L62.3 22Z','#d8b677',amber,.26)+
      p('M44.75 29.05L47.28 29.13L47 30.72H43.95Q43.98 29.7 44.75 29.05ZM59.4 29.15L61.95 29.05V30.74H58.6Q58.6 29.9 59.4 29.15Z',ink)+
      p('M62.2 18.4Q67.45 18.5 67.03 14.8C70.2 15.8 69.67 20.9 64.83 21.49Z',ivory,gold,.34)+
      // Near legs.
      p('M40.8 23.8L40.4 30.35H42.86L44.96 23.4ZM54.75 23.5L55.57 30.5H57.97L59.63 23.94Z',ivory,amber,.32)+
      p('M40.45 29.73H43.1L42.8 31.72H39.3Q39.45 30.46 40.45 29.73ZM55.44 29.72H58.18L57.95 31.72H54.39Q54.45 30.56 55.44 29.72Z',ink)+
      // A single soft scalloped silhouette with a second, shaded edge.
      p('M39.3 15.4C39.4 11.8 43.15 8.9 46.41 10.56C48.07 7.05 52.51 7.21 54.21 9.8C57.51 7.73 61.07 9.21 61.44 12.28C65.13 11.87 67.31 15.66 65.14 18.09C68.16 20.24 66.97 24.48 63.13 24.4C62.97 27.8 59.19 28.61 57.06 26.55C55.86 30.06 50.39 29.58 49.32 27.16C47.79 29.57 44.32 29.33 43.09 27.23C40.12 29.34 36.44 26.85 37.69 23.7C34.46 22.58 35.37 17.57 39.3 15.4Z',white,gold,.41)+
      p('M38.1 22.02Q40.35 26.46 44.06 24.82Q47.13 27.63 49.97 24.73Q53.55 27.61 57.3 24.17Q60.84 26.9 62.59 23.22Q65.75 23.83 66.44 20.5Q67.13 24.2 62.82 24.17Q62.34 28.8 56.94 26.04Q54.37 31.04 49.35 26.71Q46.31 30.34 43.19 26.76Q36.42 29.64 38.1 22.02Z',wool)+
      line('M49.7 13.92C48.6 12.13 51.34 11.32 51.7 12.99C52.25 15.74 48.44 16.67 47.21 14.78M57.59 14.06C55.53 14.1 55.47 11.53 57.52 11.64Q59.55 11.85 59.59 13.94M59.63 20.67C62.27 21.45 63.27 17.55 60.43 17.25C58.84 17.13 58.47 18.98 59.74 19.12M53.23 21.86C50.14 23.32 48.02 19.08 51.12 18.05Q53.35 17.51 53.03 19.55Q52.91 20.3 52.05 20.27M44.3 22.21Q45.55 24.07 47.34 22.57',wool,.45)+
      // Red silk collar and a gold bell.
      p('M36.98 22.08Q43.12 23.1 45.38 16.82L46.52 17.45Q44.65 24.72 37.92 23.77Z',red,cinnabar,.18)+
      dot(40.33,23.64,.61,amber)+dot(40.33,25.04,1.56,amber)+dot(40.33,24.9,1.35,'#e5b34b')+
      line('M39.05 24.91Q40.4 25.22 41.58 24.91M40.33 25.6V26.3',amber,.21)+dot(40.33,25.53,.28,ink)+dot(39.86,24.22,.29,white)+
      // Face, ear, and fleece cap.
      p('M34.78 12.3C33.47 13.43 33.57 16.3 31.71 18.51Q29.02 21.73 33.53 22.63Q40.96 24.17 42.09 16.68L42.86 12.13Z','#fce8bd',amber,.35)+
      p('M43.3 15.73Q45.55 14.5 48.77 16.32Q46.72 20.13 43.02 17.23Z',ivory,amber,.28)+
      p('M43.99 16.63Q46.41 16.04 47.74 16.66Q45.81 18.38 43.99 16.63Z','#e6a481')+
      p('M32.53 14.66C29.98 13.9 30.39 10.79 33.25 10.5C32.69 7.39 36.43 6.45 37.77 8.11C39.54 5.47 43.43 6.95 43.01 9.68L41.2 14.76Q38.58 15.82 37.65 13.67Q36.4 15.67 34.29 14.56Q33.84 15.46 32.53 14.66Z',white,gold,.36)+
      line('M34.55 11.7C36.86 12.76 38.14 9.39 35.78 9.37Q34.76 9.41 34.89 10.56',wool,.38)+
      dot(35.52,17.03,.6,ink)+dot(35.35,16.82,.16,white)+
      at(36.8,18.76,1,-12,'<ellipse rx="1.09" ry=".57" fill="#e99d79"/>')+
      p('M31.12 19.34Q32.44 19.23 32.5 19.77Q32.51 20.4 31.34 20.64Q30.66 20.23 31.12 19.34Z',ink)+
      line('M31.48 20.38Q32.82 22.64 34.62 20.57',ink,.27)+
      // Amber spiral horn with individually placed growth ridges.
      p('M38.74 14.78C37.98 7.38 47.48 6.2 47.28 13.41C47.2 17.18 42.72 18.73 40.91 15.75C39.45 13.45 42.32 10.86 43.79 12.91Q44.53 14.03 43.25 14.61Q43.69 13.44 42.86 13.54C42.14 13.7 42.42 15.29 43.87 14.95C46.5 14.31 44.74 10.01 42.26 11.35Q40.65 12.11 40.72 14.65Z','#daaa46',amber,.32)+
      line('M39.42 12.68L40.16 12.86M40.04 10.98L40.87 11.53M41.41 9.88L41.95 10.74M43.38 9.42L43.33 10.43M45.24 10.12L44.64 10.92M46.42 11.7L45.63 12.04M46.66 13.56L45.89 13.49M46.09 15.13L45.39 14.66M44.8 16.04L44.57 15.41M43.2 16.22L43.26 15.53',ivory,.23)
    );
  }
  window.drawSheep = function() {
    return '<g stroke-linecap="round" stroke-linejoin="round">'+landscape()+
      at(-1.65,0,1,0,blossoms())+at(2.75,0,1,0,branches())+ram()+'</g>';
  };
})();

;
// 100 × 148 mm postcard backs. All botanical paths are drawn in this file.
// The renderer has no DOM, network or storage dependencies.
(() => {
  'use strict';
  const n = x => +x.toFixed(3);
  const group = (x,y,s,r,body) => '<g transform="translate('+n(x)+' '+n(y)+') rotate('+n(r)+') scale('+n(s)+')">'+body+'</g>';
  const path = (d,c,op=1) => '<path d="'+d+'" fill="'+c+'" opacity="'+op+'"/>';
  const ink = (d,c,w=.2,op=1) => '<path d="'+d+'" fill="none" stroke="'+c+'" stroke-width="'+w+'" stroke-linecap="round" stroke-linejoin="round" opacity="'+op+'"/>';
  const dot = (x,y,r,c,op=1) => '<circle cx="'+n(x)+'" cy="'+n(y)+'" r="'+n(r)+'" fill="'+c+'" opacity="'+op+'"/>';
  const gold='#b68a47';
  const leafGold='#d0aa60';
  const escape = s => s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
  function clean(value){
    return String(value??'').replace(/\r\n?/g,'\n').replace(/\t/g,'　')
      .replace(/[\x00-\x08\x0b-\x0c\x0e-\x1f\ufffe\uffff\ud800-\udfff]/gu,'');
  }
  // Tiny pieces of gold leaf. Explicit coordinates keep a print job repeatable.
  const flecks = points => points.map(([x,y,s,a])=>group(x,y,s,a,
    path('M-.54 -.56 L.47 -.46 .5 .47 -.49 .37 Z',leafGold,.82))).join('');
  function clouds(x,y,s) {
    return group(x,y,s,0,
      path('M0 0H12.8Q13.62 0 13.62 -.54Q13.62 -1 12.84 -1H7.5Q6.4 -1 6.4 -1.52Q6.4 -2.08 7.5 -2.08H24Q24.78 -2.08 24.78 -1.61T24 -1.14H17.82Q17.26 -1.12 17.26 -.62Q17.26 -.09 17.83 -.09H29.7Q30.42 -.08 30.42 .26T29.7 .62H.3Q-.45 .61 -.45 .28T0 0Z','#dcbd80',.49)+
      ink('M15.6 1.8H26M4.2 -3.42H12.7',gold,.16,.58));
  }
  function iris(x,y,s,angle,pale=false){
    const [blue,dark,light,edge,purple]=pale?
      ['#647eb0','#394f88','#91a6ca','#c1ccdf','#506699']:
      ['#405da0','#273b76','#6684bd','#aabfe2','#485197'];
    const vein='#d5dfee';
    // The three standards, two lateral falls and a foreshortened front fall.
    return group(x,y,s,angle,
      path('M.6 1C-2 -.4 -3.3 -2 -5.2 -2.5C-8.4 -3.5 -11.1 -6.1 -10.86 -7.74Q-10.8 -8.1 -9.97 -8.13Q-9.98 -8.87 -9.25 -9.24Q-8.83 -9.6 -8.14 -9.29Q-7.46 -10 -6.44 -9.57C-3.28 -8.8 -2.87 -5.8 -.94 -4.25Z',blue)+
      path('M-9.95 -8.1C-7 -8.01 -5 -5.9 -3.75 -4C-1.9 -1.41 -1.04 -.77 .26 .65C-3.23 -2.6 -8.6 -1.84 -9.95 -8.1Z',dark,.74)+
      path('M-.4 1C.59 -3.8 1.08 -5.92 4.69 -8.4C6.8 -9.9 7.75 -9.3 8.39 -9.2Q8.72 -8.52 9.57 -8.43Q9.87 -8.14 9.64 -7.42Q10.26 -7.3 10.47 -6.73Q9.19 -2.69 5.08 -1.68C3.33 -1.22 .96 .16 -.4 1Z',purple)+
      path('M.19 .47C2.4 -3.49 5.1 -6.01 8.51 -8.22C6.41 -5.26 6.21 -2.58 .19 .47Z',light,.8)+
      ink('M.51 .1Q4.2 -5.75 8.39 -8.1M-1.07 -.65Q-4.28 -5.81 -8.68 -8.69M-1.37 -.78Q-5.28 -4.82 -8.72 -6.67',vein,.13,.65)+
      path('M0 1.3C-1.6 -1.11 -2.17 -3.06 -3.63 -5.64C-4.99 -8.15 -4.71 -11.29 -3.23 -12.48Q-2.1 -12.3 -1.61 -13.3Q-.81 -13.91 .21 -13.54Q.81 -14.2 1.59 -13.88Q2.46 -13.67 2.96 -12.71Q4.13 -12.49 4.04 -11.44C4.83 -8.96 3.5 -6.4 2.37 -4.84Q.75 -2.19 0 1.3Z',light)+
      path('M-.62 .2C.2 -2.11 -.6 -6.3 .32 -8.6Q1.91 -12.12 2.93 -12.65C4.35 -11.34 3.65 -8.07 2.26 -5.3Q1.46 -3.36 -.62 .2Z',blue)+
      path('M-2.99 -12.15C-1.74 -9 .11 -9.82 -.08 -4.72C-1.01 -7.06 -3.57 -8.37 -2.99 -12.15Z',edge,.75)+
      ink('M-.37 -1Q-1.8 -7.4 -3.41 -9.54M.14 -1.7Q.94 -8.64 2.9 -10.6M-.07 -3Q-.25 -7.97 .81 -12.67',vein,.13,.72)+
      path('M.4 .74C-4.1 -1.95 -10.3 -3.93 -14.9 .96Q-15.4 1.73 -15.19 2.86Q-15.79 3.5 -15.44 4.37Q-14.67 5.65 -12.99 5.68Q-12.42 6.83 -10.18 6.3C-7.12 5.77 -7.66 3.14 -5.48 1.75Q-3.66 .63 .4 .74Z',blue)+
      path('M-15.2 2.93Q-11.51 -2.09 -5.28 -.18C-9.2 -.16 -9.12 3.35 -12.48 4.05Q-14.04 4.42 -15.2 2.93Z',light)+
      path('M-.7 .23C3.5 -2.06 9.8 -3.31 12.72 -.3Q14.87 .52 14.53 2.14Q15.3 3.05 14.18 3.59Q14.08 4.92 12.68 5.03C11.45 6.26 8.69 5.94 7.6 4.72C5.52 2.12 4.08 1.51 -.7 .23Z',dark)+
      path('M2.74 -.14C7.26 -2.01 10.5 -1.86 12.76 -.33Q14.27 .36 14.23 2.02C11.71 .47 9.43 1.89 6.86 .62Z',light)+
      path('M-.63 .51C-2.6 -.34 -5.76 -1.28 -8.93 .73L-7 .48 -8.47 1.54 -6.93 1.24 -8.13 2.71Q-4.34 .44 -.63 .51ZM.73 .21Q4.82 -1.72 8.64 .45L6.55 .31 8.19 1.83 6.39 1.13 7.75 2.66Q4.66 .97 .73 .21Z','#f6f0d9')+
      ink('M-7.58 1.47Q-9.02 4.2 -11.8 4.94M-8.21 .66Q-10.71 2.25 -12.39 2.63M7.81 1.44Q10.12 3.59 12.24 3.82M7.57 .28Q10.91 .3 12.79 1.63',vein,.15,.76)+
      path('M-1.3 .23Q-3.79 -.24 -6.26 .81Q-3.03 .2 -1.3 .99ZM1.25 .14Q4.18 -.67 6.38 .68Q3.13 .04 1.25 .91Z','#f4bf45')+
      path('M-.24 .18C-2.99 -.15 -7.73 2.69 -7.84 6.6Q-8.64 7.23 -8.21 8.47Q-7.19 9.85 -6.18 9.37Q-5.17 10.65 -3.62 10.17Q-2.44 11.26 -.86 10.12Q1.06 10.65 1.89 9.46Q3.91 9.66 4.46 7.95C5.76 4.79 3.44 .91 -.24 .18Z',purple)+
      path('M-.15 .43C-2.22 1 -3.63 3.9 -4.57 6.75Q-5.25 8.53 -7.72 8.51C-5.49 10.79 -2.13 9.19 -1.35 6.98Q-.66 4.38 -.15 .43Z',light,.85)+
      path('M.92 1.43Q4.85 3.27 4.4 7.64C3.23 9.64 1.22 9.29 -.67 9.31C2.11 7.24 2.55 4.4 .92 1.43Z',dark,.75)+
      path('M-.32 .13Q-3.07 1.47 -4.97 4.12L-2.67 2.87 -3.7 4.82 -2.24 3.9 -2.51 5.64 -.69 4.25 -.43 5.54 .58 3.83 1.91 4.72 1.08 2.79 2.47 3.4Q.83 .39 -.32 .13Z','#f6f0dc')+
      ink('M-.3 1Q-.09 3.76 .57 5.3M-.25 1Q-2.17 3.71 -3.5 6.99M-.35 1Q-1.21 5.69 -2.2 7.77M1 3Q2.28 4.33 2.59 6.53M-4.61 3.87Q-6.03 5.11 -6.79 7.25',edge,.16,.9)+
      path('M-.32 .49Q-1.26 1.68 -1.47 4.09Q.13 2.72 -.32 .49Z','#e9a62c')+
      path('M-3.75 -2.18Q-.32 -2.28 .05 .1Q1.52 -2.94 4.31 -2.04Q1.74 -1.3 .01 1.13Q-1.91 -1.56 -3.75 -2.18Z',edge));
  }
  function irisArt(){
    let a=dot(65,20.8,15.3,'#f3dfaf')+dot(65,20.8,14.84,'#f6e6c1')+
      clouds(67,16,.85)+clouds(44,24,.76)+
      flecks([[13,12,1.3,24],[14.8,14.3,.53,40],[10.6,13.1,.48,21],[79,31.6,.93,-15],[83,28,.82,24],[85,30,.47,3],[57,5,.57,42],[55,6.2,.33,18],[35,38,.88,14]]);
    a+=path('M5.1 49.22Q30.8 45.22 72 47.3Q89.2 48.38 95 47.25Q91.8 50.19 56 51.88Q14.35 52 5.1 49.22Z','#e4ebe4')+
      ink('M10 46.75H40M69 45.28Q78 45.45 91 44.41M7.5 50.2Q21 51.08 32 50.2M12 53.32Q23.47 53.76 36.1 52.98M78 49.91H86.8','#92a9a7',.24)+
      ink('M3.9 47.82H15M82.1 46.06H95.1M27 52H62.3M18.2 54.48H27.91',gold,.22);
    const leaf=(d,c,v)=>path(d,c)+ink(v,'#e0dfb4',.15,.6);
    a+=leaf('M37 50Q27.86 24.51 7 17.46C21 24.03 28.53 44.03 31.45 50Z','#90a691','M8 18.06Q27.81 29.3 34 49.72')+
       leaf('M44.6 49.95C46.66 35.21 43.26 15.39 47.02 5.25Q47.1 31.5 49.13 49.94Z','#80998a','M46.98 7.5Q45.62 22 47.03 49')+
       leaf('M61 49Q65.72 18.44 81.69 7.03C71.72 19 69.42 34.92 66 49.69Z','#799885','M79.3 9.1Q67.53 24.45 64.83 48.8')+
       leaf('M62.1 50.1C74 42.19 77.84 27.83 94.74 27.2Q83.41 30.27 73.27 47.23L68.33 50.06Z','#a4b39a','M66 49.3Q80.9 30.36 92.09 27.71')+
       leaf('M42.32 49.98Q36.18 26.64 17.88 9.23Q29 26.82 37.59 50Z','#50796f','M20.5 12.92Q35.11 33.51 40.21 49.9')+
       path('M41.94 49.45Q36.23 27.04 33.23 18.2L34.16 18.26Q40.9 37.1 43.19 49.47ZM58.67 49.86Q62.98 37.76 65.6 28.82L66.73 28.66Q64.61 40.16 60.32 49.75ZM50.48 49.83Q53.18 30.51 54.6 17.42L55.53 18.2Q55.66 32.16 51.78 49.86Z','#496c56')+
       group(54.6,18,.8,10,path('M0 2C-2 -1.7 -2.62 -6 1.29 -10.69C.42 -6.42 3.04 -2 0 2Z','#596fa4')+
          path('M-.23 .2Q-.62 -6.24 1.29 -10.69Q-2.91 -7.14 -1.75 -2.79Z','#8ea9ce')+
          path('M-.15 5L-3.33 -5.23Q-.72 -3.58 .09 .04Q.9 -2.78 3.07 -4.37L.6 5Z','#64856c'))+
       leaf('M52.11 50C40.98 44.2 30.53 32.92 28.42 24.3Q48.17 41.46 56.76 50Z','#88a181','M29.96 26.39Q40.96 39.46 53.73 49.09')+
       iris(66.2,29.23,.91,12,true)+iris(33,20.35,1.13,-11)+
       leaf('M36.63 50Q29.86 35.52 7.25 32.83Q20.68 37.24 29.22 49.82Z','#638675','M10.02 33.63Q25.17 38 33.15 49.56')+
       leaf('M43.43 50.33C51.12 43.64 53.11 35.3 57.18 23.4Q58 39.47 48.77 49.96Z','#496f69','M45.88 50.06Q54.94 38.31 56.91 26.42')+
       leaf('M56.4 50Q50.79 31.23 44.6 24.1Q50.07 41.93 52.8 50.1Z','#6e8e76','M45.83 26.94Q52.34 40.17 54.7 49.25')+
       leaf('M68.82 50.01Q76.2 40.41 89.6 38.72Q82.16 41.11 75.12 49.91Z','#638a79','M71.66 49.91Q78.56 42.65 88.5 39.07');
    return a+path('M14.2 49.26Q22.64 48.35 41.98 49.32Q65.9 50.1 88.94 48.23L86.45 50.98L17.01 51.31Z','#e3ebe6')+
      ink('M8.02 49.32Q18.64 48.19 35 49.22T66.11 49.48Q81 48.36 89.12 48.52M30.14 51.2Q49 51.62 64.97 50.93M62.74 53.37Q70 53.73 82.15 52.18','#729394',.28)+
      ink('M14.67 48.05Q21.84 47.63 27.01 48.09M62.23 47.86H77.24M46.37 53.28H57.88M69 54.63L76.7 54.26',gold,.23);
  }
  function plum(x,y,s,rotation,tone=0){
    const [red,light,base]=[
      ['#bd3e37','#dd6050','#8d302e'],
      ['#df7563','#f09b87','#ba453c'],
      ['#f0ba9e','#f4d1b6','#d9856b']
    ][tone];
    let a='';
    for(let i=0;i<5;i++){
      const color=i%3===0?light:red;
      a+=group(0,0,[1,.94,.99,1.04,.98][i],[0,71,145,217,286][i],
        path('M.1 .1Q-3.12 -.91 -3.64 -3.66Q-4.12 -6.2 -2.32 -7.51Q-1.06 -8.57 .09 -8.02Q1.81 -8.64 3.15 -6.97C4.97 -4.9 3.1 -1.57 .1 .1Z',color)+
        path('M.12 .02C-1.87 -1.01 -2.97 -2.24 -3.31 -3.98Q-2.33 -2.65 -1.39 -2.59L-.57 -4.02 -.23 -2.29 1.06 -3.81 .86 -2.04 2.76 -3.27Q2.38 -1.33 .12 .02Z',base,.64)+
        ink('M-2.03 -7.27Q-3.17 -6.36 -3.12 -5.06M2.8 -6.42Q3.6 -5.08 2.89 -3.99','#fbd4ad',.14,.63));
    }
    a+=dot(0,0,1.42,base,.81);
    for(let i=0;i<17;i++){
      const h=2.32+(i*7%11)*.176;
      a+=group(0,0,1,i*137.5,
        ink('M0 0Q-.62 '+n(-h*.53)+' .04 '+n(-h),'#fbe7bb',.135,.97)+dot(.04,-h,.29,'#ffe5a7'));
    }
    return group(x,y,s,rotation,a+dot(0,0,.78,'#dfa84c')+dot(-.11,-.15,.35,'#fff1c4'));
  }
  function bud(x,y,s,angle){
    return group(x,y,s,angle,
      path('M-1 1.82Q-3.4 .34 -2.32 -2.01C-1.32 -4.08 1.18 -3.74 2.22 -1.9Q3.65 1.39 .19 2.43Z','#b53533')+
      path('M-1.99 -1.45Q.18 -4.84 2.06 -1.8Q1.08 -2.66 .03 -.61Q-1 1.54 -1.99 -1.45Z','#e56e59')+
      path('M-2.25 .52Q-1.6 1.54 -.89 1.26L-.58 .32 .29 1.53Q1.91 1.31 2.32 .46Q1.02 3.18 .08 3.39Q-1.69 2.8 -2.25 .52Z','#754338')+
      ink('M-1.69 -1.82Q-1.28 -2.36 -.67 -2.58','#ffe0ba',.2));
  }
  function plumArt(right){
    return dot(28.6,24.32,16.69,'#f3dcb0')+dot(28.6,24.32,16.25,'#f7e4bf')+
      clouds(4.6,20.98,.96)+clouds(52.43,9.4,.71)+clouds(46.06,40.8,.88)+
      (right>101?path('M99 6.2L'+n(right)+' '+n(5.6-(right-101)*.18)+'V'+n(13.43-(right-101)*.14)+'L99 13.7Z','#50352f'):'')+
      path('M101 5.6Q88.63 8.91 79.2 15.78L71.27 16.28L65.13 20.26L58.32 21.57L47.56 27.83Q41.25 29.98 33.12 29.18L21.31 31.11L12.87 29.71L18.17 31.68L24.02 32.22L33.71 30.92Q42.34 31.31 48.03 30.04L59.68 24.6L66.01 23.4L73.27 19.97L81.69 20.1Q90.21 14.65 101 13.43Z','#50352f')+
      path('M100 6.9Q87.2 10.41 79.84 16.68L72.26 17.14L66 20.43L58.91 22.14L49.09 27.75L59.96 23.19L66.62 21.98L72.98 18.65L81.09 17.67L87.18 13.88L92.61 13.33Z','#875441')+
      ink('M98 11.27L92.2 12.78L85.92 13.41M82 18.05L79.33 18.89L74.08 18.77M70 18.69L67.26 20.81M49.01 28.99L53.63 26.36',gold,.31)+
      path('M62.7 22.62Q55.65 19.26 51.78 13.98L42.26 10.84L37.41 4.1L41.99 9.53L52.52 12.85L60.92 18.81L66.07 20.66Z','#614136')+
      path('M79.45 18.3L73.43 28.52L62.96 34.75L58.84 39.55Q50.37 44.62 39.99 45.4Q50.45 45.45 60.29 40.74L64.12 36.07L75.11 30.46L85.02 16.24Z','#50352f')+
      ink('M75.7 27.91L81.69 28.27L90 24.67M51.95 13.38L50.24 8.4L46.29 5.51M44.12 29.45L37.7 23.81L32.88 21.78M30.48 30L24.44 26.91L17.83 26.76M65.11 34.72L70.61 36.77L75.07 35.14M31.07 30.33L25.88 35.68L13.02 38.04', '#604033',.64)+
      ink('M55.53 42.01L49.39 39.96L44.01 40.89M85.77 26.59L87.81 22.33M32.28 32L29.19 38.49L21.84 41.98M23.09 31.25L17.19 33.26L9.39 32.29M68.32 19.63L67.16 14.66L63.89 11.13','#604033',.47)+
      flecks([[11.43,14.1,1.26,-24],[9.24,15.6,.5,24],[14.17,11.95,.53,37],[77,45,1.31,21],[74.93,47.03,.58,44],[80.81,45.81,.56,-23],[57.63,4.38,.85,15],[55.12,5.32,.42,23],[33,47.81,.92,40],[38.08,49.28,.53,21]])+
      bud(36.79,4.64,.79,-59)+bud(46.04,5.8,.75,-51)+bud(87.93,22.48,.65,24)+bud(8.68,32.02,.69,-73)+
      bud(17,26.5,.86,-64)+bud(13.17,38.01,.72,-119)+bud(64,11.1,.7,-27)+bud(75.6,35,.57,62)+
      bud(39.39,45.44,.81,-104)+bud(43.55,40.99,.55,-97)+bud(22.4,41.2,.79,-115)+
      plum(49.8,12.41,.8,-12,1)+plum(38.11,23.58,.68,-41,2)+plum(72.83,16.32,1.32,22)+
      plum(84.43,26.37,.72,35,1)+plum(66.5,34.63,.87,-22,2)+plum(55.55,25.02,1.05,-14,1)+
      plum(30.12,31.7,1.04,17)+plum(55.4,42.39,.79,49)+
      group(91.15,35.95,.78,-31,path('M0 0C-4.61 .24 -4.98 3.23 -3.66 4.01Q-1.13 5.28 0 0Z','#df7668'))+
      group(15.13,47,.94,76,path('M0 0C-4.61 .24 -4.98 3.23 -3.66 4.01Q-1.13 5.28 0 0Z','#df7668'))+
      group(82.42,49,.66,118,path('M0 0C-4.61 .24 -4.98 3.23 -3.66 4.01Q-1.13 5.28 0 0Z','#be4540'));
  }
  // Deterministic line fitting works for detached SVGs and printed pages too.
  // Approximate Roman widths conservatively. Full-width Japanese takes one em.
  const unit=c=>/^\p{Mark}$/u.test(c)?0:/^[ilI .,!:;'"|]$/.test(c)?.43:
    /^[0-9]$/.test(c)?.62:/^[a-z]$/.test(c)&&c!=='m'&&c!=='w'?.69:
    /^[A-Z]$/.test(c)&&c!=='M'&&c!=='W'?.86:/^[\uFF61-\uFF9F]$/.test(c)?.57:1.05;
  const noStart=/^[、。，．・：；？！ー〜…々ヽヾゝゞぁぃぅぇぉっゃゅょァィゥェォッャュョ）〕］｝〉》」』】〙〗’”»!%),.:;?\]}]/;
  const noEnd=/^[（〔［｛〈《「『【〘〖‘“«(\[{]/;
  function lines(value,fs,spacing,width){
    const result=[];
    for(const para of value.split('\n')){
      const chars=Array.from(para);
      if(!chars.length){result.push('');continue;}
      let at=0;
      while(at<chars.length){
        let stop=at,used=0;
        while(stop<chars.length){
          const plus=unit(chars[stop])*fs+spacing;
          if(used+plus>width && stop>at)break;
          used+=plus;stop++;
        }
        if(stop<chars.length){
          if(/[a-z0-9]/i.test(chars[stop]) && /[a-z0-9]/i.test(chars[stop-1])){
            let word=stop;
            while(word>at && /[a-z0-9_'-]/i.test(chars[word-1]))word--;
            if(word>at+(stop-at)*.46)stop=word;
          }
          while(stop>at+1 && (noStart.test(chars[stop])||noEnd.test(chars[stop-1])))stop--;
        }
        result.push(chars.slice(at,stop).join(''));
        at=stop;
      }
    }
    return result;
  }
  // All coordinates are millimetres from the top left of the physical stock.
  // A pre-printed card is a separate output path: never emit existing artwork.
  function noteOptions(src={}){
    const val=(k,min,max,def)=>typeof src[k]==='number'&&Number.isFinite(src[k])?Math.min(max,Math.max(min,src[k])):def;
    const w=val('noteW',12,86,35),h=val('noteH',12,134,56);
    return {noteMode:src.noteMode===true,vertical:src.vertical===true,noteVertical:src.noteVertical!==false,
      noteX:val('noteX',7,93-w,14),noteY:val('noteY',7,141-h,73),noteW:w,noteH:h,
      noteSize:val('noteSize',2.5,6,3.25),noteText:typeof src.noteText==='string'?src.noteText.slice(0,170):
        '旧年中はお力添えをいただき\nありがとうございました\n本年もよろしくお願いいたします'};
  }
  window.postcardNoteOptions=noteOptions;
  const fontJP='Yu Mincho, YuMincho, Hiragino Mincho ProN, BIZ UDPMincho, Noto Serif CJK JP, MS Mincho, serif';
  function columns(value,capacity){
    const out=[];
    for(const para of value.normalize('NFC').split('\n')){
      const chars=Array.from(para);
      if(!chars.length)out.push([]);
      for(let start=0;start<chars.length;){
        let end=Math.min(chars.length,start+Math.max(1,capacity));
        if(end<chars.length)while(end>start+1&&(noStart.test(chars[end])||noEnd.test(chars[end-1])))end--;
        out.push(chars.slice(start,end));start=end;
      }
    }
    return out;
  }
  function columnInk(cols,right,y,fs){
    // Per-glyph positions survive browser printing, PNG export and PDF output.
    let result='<g data-flow="vertical" text-anchor="middle" font-size="'+n(fs)+'">';
    cols.forEach((col,i)=>{
      const x=right-fs*(.58+i*1.56);
      col.forEach((c,j)=>{
        if(!c.trim())return;
        const dot=/^[、。，．,.]$/.test(c),small=/^[っぁぃぅぇぉゃゅょァィゥェォッャュョ]$/.test(c);
        const cx=n(x+fs*(dot?.43:small?.09:0));
        const cy=n(y+fs*(.60+j*1.09-(dot?.43:small?.09:0)));
        const turn=/^[ー～〜…‥（）()「」『』【】［］〈〉《》〔〕＝—―－–-]$/.test(c);
        result+='<text x="'+cx+'" y="'+n(cy+fs*.36)+'"'+(turn?' transform="rotate(90 '+cx+' '+cy+')"':'')+'>'+escape(c)+'</text>';
      });
    });
    return result+'</g>';
  }
  function noteSvg(config){
    const o=noteOptions(config),fs=o.noteSize,x=o.noteX,y=o.noteY,w=o.noteW,h=o.noteH;
    const text=clean(o.noteText);
    let body='',over=false;
    if(o.noteVertical){
      const cols=columns(text,Math.floor((h/fs-.14)/1.09));
      const maxCols=Math.max(0,Math.floor((w/fs-1.16)/1.56)+1);
      over=cols.length>maxCols||h<fs*1.23;
      body=columnInk(cols.slice(0,maxCols),x+w,y,fs);
    }else{
      const rows=lines(text,fs,fs*.03,w-.32*fs);
      const maxRows=Math.max(0,Math.floor((h/fs-1.25)/1.55)+1);
      over=rows.length>maxRows;
      body='<g data-flow="horizontal" font-size="'+n(fs)+'" letter-spacing="'+n(fs*.03)+'">';
      rows.slice(0,maxRows).forEach((row,i)=>{
        if(row)body+='<text xml:space="preserve" x="'+n(x+.12*fs)+'" y="'+n(y+fs*(.99+i*1.55))+'">'+escape(row)+'</text>';
      });
      body+='</g>';
    }
    return '<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="148mm" viewBox="0 0 100 148" lang="ja" xml:lang="ja" role="img" aria-label="余白に追い刷りする挨拶文" data-stock="true" data-overflow="'+over+'" font-family="'+fontJP+'" fill="#151515">'+body+'</svg>';
  }

  function layout(title,body,signature,size,scale,vertical,available){
    let y=0, divider=0,overflow=false;
    const blocks=[];
    function add(str,kind,sz,tracking,leading,width,min){
      if(!str)return;
      const fs=sz*scale,spacing=fs*tracking;
      const rows=lines(str,fs,spacing,width);
      if(fs<min)overflow=true;
      if(y){
        if(blocks[0].kind==='title' && blocks.length===1){
          divider=y+3.25*scale; y+=7.8*scale;
        }else y+=5.6*scale;
      }
      const longest=Math.max(...rows.map(line=>Array.from(line).reduce((t,c)=>t+unit(c)*fs+spacing,0)));
      const position=kind==='title'?'middle':kind==='signature'?'end':rows.length===1?'middle':'start';
      const x=position==='middle'?50:position==='end'?89:Math.max(10,Math.min(28,(100-longest)*.5+1));
      blocks.push({kind,rows,fs,spacing,leading:leading*fs,x,position,top:y});
      y+=fs*(1.12+leading*(rows.length-1));
    }
    const longestTitle=Math.max(0,...title.split('\n').map(t=>Array.from(t).length));
    const head=longestTitle<=10?6.9:longestTitle<=15?Math.min(6.3,74/longestTitle):5.4;
    add(title,'title',head,longestTitle<=8?.14:.045,1.56,84,3.3);
    if(vertical&&body){
      const fs=size*scale;
      const signSize=Math.max(3.25,Math.min(4,size*.91))*scale;
      const signRows=signature?lines(signature,signSize,signSize*.028,76).length:0;
      const reserved=signRows?signSize*(1.12+(signRows-1)*1.58)+5.6*scale:0;
      if(y){divider=y+3.25*scale;y+=7.8*scale}
      const room=available-y-reserved;
      const limit=Math.max(1,Math.floor((room/fs-.14)/1.09));
      const cols=columns(body,limit);
      const width=(1.16+1.56*(cols.length-1))*fs;
      if(fs<2.6||width>80)overflow=true;
      blocks.push({kind:'verticalBody',cols,fs,x:50+Math.min(80,width)/2,top:y});
      y+=(Math.max(1,...cols.map(c=>c.length))*1.09+.14)*fs;
      if(width>80)y=Math.max(y,available*(width/80));
    }else add(body,'body',size,.032,1.68,79,2.6);
    add(signature,'signature',Math.max(3.25,Math.min(4,size*.91)),.028,1.58,76,2.6);
    return {y,divider,blocks,overflow};
  }
  window.drawBack=function drawBack(config={}){
    if(config.noteMode===true)return noteSvg(config);
    const theme=['ayame','plum','plain','photo'].includes(config.theme)?config.theme:'ayame';
    const hasPlant=theme==='ayame'||theme==='plum', blue=theme==='ayame';
    const paper=blue?'#fbfaf4':theme==='plum'?'#fff9ef':'#ffffff';
    const color=blue?'#243e4a':theme==='plum'?'#483635':'#000000';
    const accent=blue?'#2e4780':theme==='plum'?'#98372e':color;
    const [title,body,signature]=[config.title,config.message,config.signature].map(v=>{
      const t=clean(v);return t.trim()?t:'';
    });
    const size=Math.min(6,Math.max(3,Number(config.size)||4));
    const photo=typeof config.photo==='string' && /^data:image\/(?:jpeg;base64,\/9j\/|png;base64,iVBORw0KGgo)[a-z0-9+/]*={0,2}$/i.test(config.photo)?config.photo:'';
    const hasText=!!(title||body||signature);
    const image=(x,y,w,h)=>'<image x="'+n(x)+'" y="'+n(y)+'" width="'+n(w)+'" height="'+n(h)+'" preserveAspectRatio="xMidYMid '+(config.fit==='contain'?'meet':'slice')+'" href="'+photo+'"/>';
    const words=Array.from(clean(config.topWords).replace(/\n/g,' ').trim()).slice(0,24).join('');
    const logo=typeof config.topImage==='string'&&/^data:image\/jpeg;base64,\/9j\/[a-z0-9+/]+=*$/i.test(config.topImage)?config.topImage:'';
    const motif=config.topArt==='image'&&logo?'image':['sheep','stamp','blossom'].includes(config.topArt)?config.topArt:'none';
    const year=Number.isInteger(config.topYear)&&config.topYear>=1900&&config.topYear<=2200?config.topYear:2027;
    let banner='',band=6;
    if(words){
      const align=['start','end'].includes(config.topAlign)?config.topAlign:'middle';
      const x=align==='start'?9:align==='end'?91:50;
      const paint=({red:'#a3312a',dark:'#302b26',blue:'#24466a',gold:'#976728'})[config.topColor]||'#a3312a';
      const fs=Math.min(Math.max(4,Number(config.topSize)||8),12,81/(Array.from(words).length*1.16));
      banner+='<text x="'+x+'" y="'+n(band+fs)+'" text-anchor="'+align+'" fill="'+paint+'" font-size="'+n(fs)+'" letter-spacing="'+n(fs*.14)+'" font-weight="bold">'+escape(words)+'</text>';
      band+=fs+4;
    }
    if(motif==='sheep'){
      banner+=group(0,band,1,0,window.drawSheep());band+=37;
    }else if(motif==='stamp'){
      const z='子丑寅卯辰巳午未申酉戌亥'[(year-4)%12];
      banner+=group(0,band,1,0,clouds(6,13,.91)+clouds(67,10,.91)+
        '<rect x="39" y="1" rx="3" width="22" height="22" fill="#b3392e"/><rect x="40" y="2" rx="2.2" width="20" height="20" fill="none" stroke="#fff5df" stroke-width=".42"/>'+
        '<text x="50" y="17.6" text-anchor="middle" font-size="14" fill="#fff9ec">'+z+'</text><text x="50" y="30" text-anchor="middle" font-size="5" letter-spacing="1.1" fill="#87602d">'+year+'</text>');
      band+=32
    }else if(motif==='blossom'){
      banner+=group(0,band,.99,0,clouds(13,12,1)+clouds(57,9,1)+plum(39,9,.76,-15)+plum(51,12,1.18,8)+plum(62,6,.62,19));
      band+=23
    }else if(motif==='image'){
      banner+='<image x="8" y="'+n(band)+'" width="84" height="31" preserveAspectRatio="xMidYMid meet" href="'+logo+'"/>';band+=33
    }
    const minTop=banner?band+(photo?31:6):photo?46:hasPlant?39:10, bottom=(photo||banner)&&hasPlant?132:137;
    const available=bottom-minTop;
    let scale=1,set;
    for(const requested of size>4.5?[size,4.5]:[size]){
      scale=1;
      set=layout(title,body,signature,requested,scale,config.vertical===true,available);
      for(let i=0;i<24 && set.y>available;i++){
        scale*=Math.max(.8,Math.min(.97,Math.sqrt(available/set.y)));
        set=layout(title,body,signature,requested,scale,config.vertical===true,available);
      }
      if(set.y>available){
        scale*=available/set.y*.98;
        set=layout(title,body,signature,requested,scale,config.vertical===true,available);
      }
      if(!set.overflow)break;
    }
    let art='<rect width="100" height="148" fill="'+paper+'"/>';
    let top=11;
    if(banner){
      art+=banner;top=band+5;
      if(photo){
        const h=Math.min(64,Math.max(22,bottom-set.y-band-8));
        art+=image(9,band+2,82,h);top=band+h+8
      }
      if(hasPlant)art+=ink('M34 139H43M57 139H66',gold,.18)+
        (blue?iris(50,139.5,.29,-10):plum(50,139,.47,12))
    }else if(photo){
      if(!hasText && theme==='photo')art+=image(0,0,100,148);
      else{
        const height=hasText?Math.min(69,Math.max(30,bottom-set.y-16)):hasPlant?116:132;
        art+=image(8,8,84,height);top=height+16;
        if(hasPlant)art+=ink('M34 139H43M57 139H66',gold,.18)+
          (blue?iris(50,139.5,.29,-10):plum(50,139,.47,12));
      }
    }else if(hasPlant){
      const factor=Math.min(1,(bottom-set.y-5)/56);
      const shift=hasText?Math.min(9,Math.max(0,(bottom-set.y-67)*.18)):46;
      art+=group(50*(1-factor),shift,factor,0,blue?irisArt():plumArt(50+50/factor));
      top=shift+factor*56+5;
    }
    const y0=top+Math.max(0,bottom-top-set.y)*.45;
    if(hasPlant && set.divider){
      const y=n(y0+set.divider);
      art+=group(50,y,scale,0,ink('M-11 0H-2.1M2.1 0H11',gold,.16)+path('M-.8 0 0 -.66 .8 0 0 .66Z',leafGold));
    }
    for(const block of set.blocks){
      const {kind,rows,fs,spacing,leading,x,position,top:dy}=block;
      if(kind==='verticalBody'){
        art+='<g fill="'+color+'">'+columnInk(block.cols,x,y0+dy,fs)+'</g>';continue;
      }
      const c=kind==='title'?accent:color;
      const z=fs<1?20:1;
      art+='<g fill="'+c+'" font-size="'+n(fs*z)+'" letter-spacing="'+n(spacing*z)+'" text-anchor="'+position+'"'+(z===1?'':' transform="scale(.05)"')+'>';
      rows.forEach((line,i)=>{
        if(line)art+='<text x="'+n(x*z)+'" y="'+n((y0+dy+fs*.89+i*leading)*z)+'" xml:space="preserve">'+escape(line)+'</text>';
      });
      art+='</g>';
    }
    return '<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="148mm" viewBox="0 0 100 148" lang="ja" xml:lang="ja" role="img" aria-label="はがきの裏面" data-overflow="'+set.overflow+'" font-family="Yu Mincho, YuMincho, Hiragino Mincho ProN, BIZ UDPMincho, Noto Serif CJK JP, MS Mincho, serif">'+art+'</svg>';
  };
})();
