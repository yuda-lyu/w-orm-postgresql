# 規則帳本:條件(find)與排序(order)

本檔為 `rulebook.md` 之分冊(2026-12-30 起,只搬移),總說明與索引見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依索引找到所在之檔.

## 〔條件(find)之支援範圍〕

- 轉譯路徑(第 58 項起):`select`/`delAll` 之 find 先經 `src/cvFind.mjs` 之 `cvFind`——**第一步 `cvOrmFind(find)`(wsemi ≥ 1.9.20,系列共用形狀檢核,回傳全新 null 原型深複本)**,第二階段 `lowerFind`(`import lowerFind from 'wsemi/src/lowerFind.mjs'`〔wsemi ≥ 1.9.25,第 94 項①自本套件移入〕,零 import,方言中立 IR,PG 專屬限制由 `dialectPg.checkColumn`/`maxParams` 注入)——再由 `emitKnex`(IR → knex where/order)與 `buildSql`(`buildSelect`/`buildDelete`,knex 只建 SQL 不連線,輸出經 `verifySql` 驗證)產生 `{query, values}` 交 `pgq`;select 與 delAll 共用同一檢核,故同一 find 命中之數據即刪除之數據(S1).
- 支援範圍(白名單,與系列〈一之三〉一致):
  - 頂層:未給、`undefined`、`{}`(含 `Object.create(null)` 之空物件)為全部;其餘須為條件物件.
  - 欄位等值 `{欄: 純量|null}`,多欄隱含 AND(`null` → `is null`).
  - 欄位運算子:`$eq $ne $gt $gte $lt $lte`(值為純量;`$eq/$ne` 可為 null)、`$in $nin`(值為純量陣列,元素不收 null;`$in:[]` 為恆假允許,`$nin:[]` reject).同欄可並列多個運算子(AND).
  - 文件層:`$and`、`$or`(非空陣列,元素為**非空**條件物件);欄位鍵可與 `$and/$or` 並列(AND).
  - 純量:字串(不含 NUL 與孤立代理字元)、有限數值(含 `-0`)、布林、有效 Date.
  - 欄名鍵(兩層):①共用層(wsemi)識別字 `^[\p{L}_][\p{L}\p{M}\p{N}_]*$`、1–128 字元、禁 `__proto__`;②pg 專屬(`dialectPg.checkColumn`):≤63 bytes(UTF-8 計,PG 識別字上限,超長被伺服器靜默截斷;伺服器編碼須為 UTF8)、拒收 6 個系統欄名;`Infinity`、`oid` 為一般欄名.欄是否存在、大小寫由 PG 回報(不查 schema;錯拼為函數名或表名同名者回報 42703,S15).
  - 上限(共用預設,pg 不下調):深度 32、`$and/$or` 長度 1000、`$in/$nin` 長度 10000、節點 100000、欄名 128 字元;pg 專屬:單一 find 綁定參數 ≤ 65535(`lowerFind` 之 `maxParams`,計數契約:cmp 1、in 每元素 1、bool/null/空 in 0).
  - pg 專屬轉譯:布林值 → `bool` 節點(等值/不等值 `IS TRUE`/`IS FALSE`,三值;其餘比較 `>= TRUE` 字面值);`$in:[]` → 恆假 `false`(不引用欄位、無綁定);`$..$` 字串無特殊處理(S13).
- **不支援者一律 reject**(整批性錯誤,訊息格式 `invalid find: <原因> at [<路徑>]`):白名單外運算子(`$not $nor $regex $options $exists $notExists $type $where $expr $like $ilike $null $notNull $equals $custom $custom_array $custom_object $years_ago…$seconds_ago` 與一切其他 `$` 鍵)、欄位層 `$and/$or`、`$or` 給物件、JSON 取值鍵(`欄->k` 等)與 `::型別` 轉型鍵、含 `.` `"` `'` 空白 `*` `;` `-` 之欄名鍵(含表.欄)、數字開頭之鍵、`__proto__`、系統欄名(`ctid tableoid xmin xmax cmin cmax`)、>63 bytes 之欄名、子查詢物件、`undefined`、NaN、±Infinity(值)、無效 Date、**bigint、Buffer**、孤立代理字元、NUL、RegExp/Map/Set/函數/Symbol/類別實例/包裝物件作為值、空物件、陣列作為欄位值(請用 `$in`)、巢狀非運算子鍵、`$nin:[]`、`$and/$or` 內之 `{}`(含 `$and:[{name:'aa'},{}]`)、`$in/$nin` 元素含 null、`$gt…$lte` 給 null、Symbol 鍵/不可列舉/存取器/繼承屬性、原型被改為 `null`/`Object.prototype` 之內建品牌物件(Map、Set、Promise、TypedArray…)、頂層 Proxy 空物件、深度>32、`$and/$or`>1000、`$in/$nin`>10000、綁定參數>65535、節點>100000.(`$..$` 字串與欄名 `Infinity` 不在此列:分別為字面值與一般欄名.)
- 保留之恆假:`{c:{$in:[]}}` = 恆假(select 無命中、delAll 刪 0),不引用欄位,故錯欄不被回報(設計限制).
- 語意:SQL 三值邏輯(`{a:null}` → `is null`;`$ne`、`$nin` 不含 NULL 列,**含布林 `$ne`**——第 33 項批 1 起 `{ok:{$ne:true}}` 不再含 NULL 列);不支援 `$regex`、`$like/$ilike`.系列可攜寫法(7 後端實測一致):排除 NULL `{$and:[{f:{$ne:null}},{f:{$ne:x}}]}`,含 NULL `{$or:[{f:null},{f:{$ne:x}}]}`.
- **頂層 find(使用者裁示 B,見〈delAll 與 find 之頂層語意〉;取代審計 Q3「維持現況」)**:僅 `undefined`(未傳)與一般物件(`{}` 為全部)可作頂層 find;`null`、`false`、`true`、`0`、`''`、任何數值(含 NaN、±Infinity)、字串、bigint、Symbol、陣列(含 `[]`、`[{}]`、`[{…}]`、巢狀陣列)、函數、Date、RegExp、Map、Set、Promise、Error、類別實例、繼承屬性者等一律整批 reject(`invalid find: … got [null|array|<tag>|<typeof>] at [find]`),不得視為 `{}`.`select` 與 `delAll` 共用.陣列僅可作為 `$and/$or` 之清單.
  - 測試:`api-find`〈top-level value that is not a condition object…〉(21 種值 × select/delAll,資料不變、各發 1 次 error 事件;另測 `undefined`/`{}` 仍為全部)、`unit-cvfind`〈top-level value…rejects〉(25 種)、`api-find-whitelist` T 組(wsemi 案例表 T01–T39).
- `$..$` 字串(S13,第 58 項起):首尾皆 `$` 之字串於所有比較運算子皆為綁定參數字面值(原 mongo-sql 視為欄引用,第 33 項批 1 曾以 `$in/$nin` 改寫並於 `$gt…$lte` reject,該改寫與限制隨 mongo-sql 移除而取消);`$nin` 之表名守門(`ninOk`)移除,表名不影響任何運算子.
- **非缺陷聲明**:本套件之支援範圍(運算子集合、NULL、`$regex`、大小寫之語意)屬設計.**不得**僅因「MongoDB 或其他 w-orm 套件支援」而視為缺陷、撰寫建議書或自行擴充;擴充或改變語意須主控同意.
- **系列最低要求**:①同一 find 於 select 命中之數據即 delAll 刪除之數據;②不支援之運算子與無法轉譯之值必須 reject,不得靜默忽略、改變語意或擴大刪除範圍;③不得因條件清單恰為空或值為 `undefined` 而刪全表.

## R1 條件(find)與排序(order)經單一擁有者檢核並建成 IR 後才建句

- 規則:凡把呼叫端提供之 find、order 轉成 SQL 者,先經 `src/cvFind.mjs` 之 `cvFind(find)`(回傳 IR)、`cvOrder(order)`(回傳 `[{c, dir, nulls}]`);檢核早於快取查詢與連線;失敗 → `emitError(mode, null, err)` 後 `Promise.reject(err)`(`err` 為 `Error`);驗證過程中任何例外(呼叫端物件之 getter、Proxy trap、`Symbol.toStringTag` 拋錯)一律轉為 `invalid find`;`cvFind` 可重入(內層呼叫不重置外層預算);select 與 delAll 共用;不擴充支援範圍.**find 之形狀檢核由 wsemi `cvOrmFind` 擁有(R11)**;`cvOrder` 仍用本模組之 `chkKey`/`readOwn`(order 不屬系列 find 白名單,但鍵與 find 同文法,S16).
- **訊息內之片段**(路徑、欄名、`order` 之方向)一律經 `src/cvFind.mjs` 之 `clean`: 控制、格式與行分隔字元(wsemi `maskDiagCtrl`)與孤立代理碼元各換為 `?`,逾長者以 wsemi `strTruncate` 截斷;`find`、`order` 與欄名之訊息一致(2027-01-02 起孤立代理碼元於 `order` 與欄名亦換為 `?`;`save` 之資料鍵含孤立代理者不在欄名檢核回報,見 `rulebook_str.md`).盤點:`src/cvFind.mjs` 搜 `slice\(-` 預期 0.測試:`unit-cvfind`〈should replace each lone surrogate by ? the same way …〉.
- 輸出必為**全新複本**:`cvOrmFind` 之複本為 null 原型;`lowerFind` 之 IR 節點為 null 原型,陣列元素以 `Object.defineProperty` 附加(不用 `push`/索引指派:`Array.prototype` 上之數字索引 setter 會吞掉元素而令條件變寬,外審 sol F01);`cvOrder` 項目為 null 原型.不得改回「驗證後傳原物件」,亦不得在第二階段讀呼叫端原物件(S10).`Object.defineProperty` 之描述子字面量一律 `__proto__: null`(免受 `Object.prototype.get/set` 汙染).
- 只有本模組 `fail()` 所建之 Error(模組私有 `WeakSet ours`)才原樣重拋;其餘例外(含 `cvOrmFind`、`lowerFind` 所拋者)一律包成**新** `Error('invalid find: … at […]')`/`invalid order`(保留其訊息),reject 值恆為本模組建立之 `Error`.
- 陣列(`cvOrmFind` 複本中之 `$and/$or` 清單、`$in/$nin`)於 `lowerFind` 以 `length` 與索引**讀取**走訪(不呼叫 `forEach/map`);**建立**輸出時一律不以索引指派寫入陣列.
- 建句(`buildSelect`/`buildDelete`)見 R12;欄名解析之結構性規則見 R13.
- 盤點:`rg -n "buildSelect\(|buildDelete\(" src/WOrmPostgresql.mjs` → 站點全集見 R6;判準:接受呼叫端條件之站點(select、delAll)必經 `cvFind`(早於 `new PgClient`),其餘站點之條件由 `lowerFindEq(pkName, cleanPk(pkv))`(wsemi `lowerFindEq`,第 94 項①前名 `eqNode`)構成(R5).
- 測試:`test/unit-cvfind.test.mjs`、`test/unit-irsemantics.test.mjs`(wsemi 契約表掛接)、`test/api-find.test.mjs`(S1–S8,含汙染、第 76 項)、`test/api-matrix.test.mjs`;`lowerFind` 本體之契約測試在 wsemi(第 94 項①起,原 `unit-lowerfind` 62 案移出).

## R2 運算子白名單之單一來源

- 運算子集合與值型別之唯一來源為 wsemi `cvOrmFind`(第 33 項批 1 起;原 `src/cvFind.mjs` 之 `OPS_*` 常數與 `chk*` 形狀檢核已移除,轉譯自第 58 項起為 `lowerFind` → `emitKnex` → `buildSql`,只依 `cvOrmFind` 複本之已知運算子);README〈條件(find)白名單〉與本帳本只引用不另列.新增運算子須先與主控確認(不擴充),且須由 wsemi 修改(本套件不得自行放寬).

## R3 order

- 規則:僅接受 `undefined/null/{}` 或一般物件;鍵與 find 同文法(僅識別字;含 63 bytes 與系統欄檢核,S16);值為 `asc|desc`(不分大小寫,可接 `nulls first|last`),輸出正規化為小寫固定字面值,由 `emitOrder` 以 `orderByRaw` 發射(不經 knex 之方向參數:其對非法方向靜默改為 asc).字串、陣列、`1/-1`(舊況 `{time:-1}` 被當 `time - 1` 升冪排序)、含分號或子查詢之方向、JSON 取值鍵與 `::` 轉型鍵一律 reject,訊息 `invalid order: …`.(run02 起破壞性變更 C5/C5A:全庫無呼叫端使用 order 之 JSON/轉型鍵,主控 R3 裁示.)
- **一般物件之判定單一擁有者 = wsemi `isPlainObj`**(第 789 項,2026-12-01,wsemi ≥ 1.9.91;dspec〈輸入參數之檢測機制〉表 O1、§4 V4):`import isPlainObj from 'wsemi/src/isPlainObj.mjs'`(`cvFind.mjs` 1 次);原自寫匯出 `isPlainObject`(以 `Object.prototype.toString` 之內部標籤加「原型 === 本 realm 之 `Object.prototype` 或 `null`」判定)已刪,src 不得再有本地之一般物件判定.語意:只看原型(含他 realm 之原生 `Object` 原型)、不讀 `Symbol.toStringTag`、不觸發 `get` 陷阱、判型拋錯回 false 而不拋;其後 `readOwn` 只讀自有屬性描述子.
  - 行為改變(修前 → 修後;以本輪之暫存探針〔結案已清〕對 28 種形態比對,7 格不同,其餘 21 格逐字相同):他 realm 之一般物件 `order must be a plain object` → 接受;`get` 陷阱偽造標籤(`'Array'`)之 Proxy 一般物件 → 接受;`get` 陷阱拋錯而原型、鍵、描述子可讀之 Proxy `must be a readable value` → 接受(`get` 從不被呼叫;`Proxy({})` 為無排序);自有 `Symbol.toStringTag` 資料屬性 `order must be a plain object` → `symbol key is not allowed`;`arguments` 物件 → `non-enumerable property [length] is not allowed`;`getPrototypeOf` 陷阱只於第 1 次拋錯者 `must be a readable value` → `order must be a plain object`(判斷函數吞下一次性拋錯,同 R19 已知限制 6).不變:陣列、類別實例、`Object.create(類別實例)`、Date、Map、Error、型別陣列、String 包裝物件、函數、數字、字串(他 realm 之陣列、類別實例、Date、Map、函數亦然)仍 `order must be a plain object`;已撤銷之 Proxy、拋錯之 `Symbol.toStringTag` 存取器、恆拋錯之 `getPrototypeOf`、`ownKeys` 拋錯仍 `must be a readable value`.README〈Breaking changes (`order` judged by its prototype)〉已載.
  - 盤點:`rg -n "isPlainObject|isPlainObj" src`(判準:`cvFind.mjs` 之 import 1 與呼叫 1,`isPlainObject` 0);`unit-cvfind`〈owns no local plain-object judgment〉以去註解之識別字比對鎖定(附正例自測).
- 測試:`unit-cvfind` U8、〈cvOrder: the plain-object judgment is wsemi isPlainObj〉(第 789 項:他 realm、null 原型、不觸發 `get`、偽造標籤、自有標籤屬性、`arguments`、`get` 陷阱拋錯、18 種仍拒收者、守門);`unit-readable-align` A2〈getPrototypeOf trap that throws on the first read only〉(第 789 項改斷言);`api-find` S7.

## R11 find 之形狀檢核單一擁有者 = wsemi `cvOrmFind`;本套件只做 pg 專屬第二階段(第 33 項批 1;S9–S14;第 58 項後第二階段改為 `lowerFind`)

- 規則:`cvFind(find)` 的**第一步**必為 `cvOrmFind(find)`(`import cvOrmFind from 'wsemi/src/cvOrmFind.mjs'`,預設 opt,不下調上限,不提供放寬運算子或欄名之開關),取得全新 null 原型深複本;其後**只走訪該複本**(不得再讀 `find` 原物件),交 `lowerFind(copy, {maxParams: dialectPg.maxParams, checkColumn: dialectPg.checkColumn})`,只做下列 pg 專屬工作,不重寫形狀規則(型別、運算子集合、空集合、欄名文法、異常結構、上限皆屬 wsemi):
  1. 欄名鍵 ≤63 bytes、拒收 6 個系統欄名(`dialectPg.checkColumn`,R13);
  2. 綁定參數計數 ≤ 65535(`maxParams` 必填,計數契約見 R14);
  3. 布林節點、恆假 in 節點之 IR 表達(R14);
  4. 輸出全新 null 原型(免疫 `Object.prototype` 汙染).
  (原 `$nin` 表名守門、`$eq` → `$equals`、布林 `$ne` 反相、`$..$` 改寫、`$and/$or` 轉索引物件、碰撞收集器、`Infinity` 排除皆為 mongo-sql 之性質,隨其移除.)
- 例外處置:`cvOrmFind` 與 `lowerFind` 所拋之 `Error` 與其他例外一律包成本模組建立之新 `Error`(訊息保留 `invalid find: <原因> at [<路徑>]`);成功路徑不吞例外.
- 時序(S11):`select`/`delAll` 於 `new PgClient`、`connect`、`query` 之前呼叫 `cvFind` 與 `buildSelect`/`buildDelete`;失敗 → `emitError(mode, null, err)` 一次後 `Promise.reject(err)`;`change` 不發.
- 盤點指令(可重跑):
  - `rg -n "cvOrmFind\(" src` → 恰 1(`src/cvFind.mjs` 之 `cvFind`);`rg -n "^import cvOrmFind" src` → 恰 1.判準:已套.
  - `rg -n "cvFind\(" src/WOrmPostgresql.mjs` → 2(select、delAll),均早於 `new PgClient`(已套).
  - `rg -n "\$like|\$ilike|\$null|\$notNull|\$equals|->>|#>|::" src/cvFind.mjs` → 僅出現在註解(order 與 find 同文法,已無 JSON/轉型鍵).
- 站點全集(find 入口):select(`cvFind` → `getCache` → `buildSelect`)、delAll(`cvFind` → `buildDelete`);selectByPk、del、save 之條件由主鍵值構成(R5),不收呼叫端 find.
- 軸:頂層 × 位置(欄位值、運算子值、`$in/$nin` 元素、`$and/$or` 元素、運算子物件)× 型別 × 規模 × 異常結構 → wsemi 案例表(255 案)逐案對公開 `select`/`delAll`;pg 專屬軸(欄名 63 bytes、系統欄、函數名欄、`$..$`、布林 `$ne`、綁定參數、表名)另測(`api-find`、`api-matrix`).
- 測試與指令:`npx mocha test/api-find-whitelist.test.mjs --timeout 180000`;`npm test`.變異(須轉紅):①拿掉 `cvOrmFind` 呼叫;②驗證後改走訪原物件;③檢核放到送 SQL 之後.

## R13 欄名解析結構性規則(第 76 項;S15)

- 規則:欄名一律**未限定**引用(`"c"`,不寫 `"t"."c"`),表一律加固定別名 `"$t"`(`$` 不可能出現在合法欄名鍵,故整列參照 `"$t"` 不可達);`dialectPg.checkColumn` 拒收 6 個系統欄名(PG 不允許建立同名欄,未限定時可被解析為系統欄,條件可能對全表成立);find、order、`opt.pk`(建構拋 `invalid opt.pk: system column names (...) are not supported`)、`save(autoInsert:false)` 資料鍵與 `createTable` 欄名共用同一檢核(`cvColumn`).
- 依據(PG 17 實測):`"t"."concat"` 在表無此欄時被解析為函數 `concat(t)`(整列為引數)而條件成立;未限定 `"concat"` 為 42703;未限定時欄名等於表名會解析為整列參照,加別名後不可達;6 系統欄 PG 以 42701 拒絕建立.`oid` 在 PG ≥ 12 為一般欄,不拒.
- 限制(已載於 README):視圖輸出欄可取名同系統欄(被拒收,為收窄);63 bytes 以 UTF-8 計,非 UTF8 伺服器編碼下長多位元組欄名可被伺服器截斷而解析到他欄(HEAD 同,非回歸);PG ≥ 12;insert/insertBulk/save(autoInsert:true) 不預先拒收系統欄名(寫入路徑無「條件變寬」之危險,由 PG 回報).
- 備選未採:建構後首次使用時讀 `pg_attribute` 欄名集合(多一次查詢、連線後才 reject、DB 錯誤型別改變);結構性機制已覆蓋全部已知危險.
- 測試:`api-find`(函數名/表名同名欄 × 4 種 find,select 42703 / delAll 字串 / 資料不變 / 1 次 error 事件;系統欄 6 個 × find/order;大小寫變體)、`unit-sqlbuild`、`api-write-safety`(`opt.pk`、寫入路徑系統欄).

## R14 `lowerFind` 之 IR 契約(第 58 項建立;第 94 項①移入 wsemi ≥ 1.9.25;S18)

- 規則:`lowerFind` 已移入 wsemi(`wsemi/src/lowerFind.mjs`;主鍵等值節點 `eqNode` 改名 `wsemi/src/lowerFindEq.mjs`),**零 import**、不含任何資料庫/建構器/方言專屬名稱(由 wsemi 之契約測試讀檔守門;本套件**不再持有副本**,`src/` 不得再出現 `lowerFind.mjs`);檔頭即 IR 契約:六種節點(`and/or` n 元,≥2 項,單項展開、同型攤平;`cmp`、`bool`、`null`、`in`),葉節點帶來源路徑 `p`(供後續映射遍回報 `invalid find: <原因> at [<路徑>]`,不參與語意,快取鍵忽略),`opt.maxParams` **必填**(`typeof number` 且 > 0;不限者傳 `Infinity`;核心不預設任何方言上限),`opt.checkColumn` 選填;`in{vs:[]}` 恆假只有一種語意(結果集為空),是否引用欄位由發射器自決、**不得影響結果集**(R7:PG 發射為 `false`,不引用欄位);`and/or` 之深度/寬度上限與平衡二分由發射器處理(核心不因方言上限限制攤平寬度);`bool` 節點語意為 SQL 三值(NULL 列不命中任何布林比較含 ne),各方言字面值自選(R11 裁示:PG 於 `=`/`$ne` 為字面值而 `$in/$nin` 內布林為綁定參數,維持並載入已知限制,IR 移 wsemi 前定案).
- 契約資產(第 94 項①已移入 wsemi,使其他後端可獨立對拍):wsemi `_lowerFindCases`(`semantics` 85 筆節點語意期望表:id → node → find → 期望 IR → 期望命中集合;`seed()` 固定 6 列;`snapshots` 73 筆 IR 快照),本套件**不另存**(原 `test/tools/ir-snapshots.json`、`genIrSnapshots.mjs` 已刪)。本套件只保留 pg 自有之 SQL 骨架 `test/tools/irSemantics.mjs` 之 `SQL`(id → where 子句與綁定值,40 筆,全手寫),以 id 掛接 wsemi 表;`unit-irsemantics`(5 案)守:①`SQL` 之每個 id 存在於 wsemi 表;②wsemi 表之每個 id 有骨架或明列於 `NO_SQL_SKELETON`(免除,現 45 筆),兩者不重疊;③`SEMANTICS` = wsemi 之 find/ir/hits + 本套件 where/values;④經本套件 `cvFind`(pg 的 maxParams/checkColumn)所得 IR = wsemi 期望 IR。wsemi 新增 id 時本套件即紅,須補骨架或明列免除。
- 盤點:`rg -n "lowerFind" src` 須只剩 `import lowerFind from 'wsemi/src/lowerFind.mjs'`、`import lowerFindEq from 'wsemi/src/lowerFindEq.mjs'`、使用處與註解;`rg -n "\./lowerFind|eqNode|ir-snapshots|genIrSnapshots|unit-lowerfind|[ (\`]src/lowerFind" src test` 須只剩 `unit-irsemantics` I5 守門碼自身(`CLAUDE_*.md` 之歷史紀錄除外).
- 時程(主控 R8):第 94 項①已完成 pg 部分(`lowerFind` 移入 wsemi 1.9.25,pg 改 import);reladb 採用(含型別化第二遍之 PoC)、mdb 繼承由主控另排;第 87 項(mdb 負偏移時區之浮動時間)併入 reladb 採用階段評估.
- 測試:`lowerFind` 本體契約測試在 wsemi;本套件 `unit-irsemantics`(5 案)、`unit-sqlbuild`(IR → 精確 SQL,逐筆取 `SEMANTICS`)、`api-matrix`(真 PG 命中集合,逐筆取 `SEMANTICS`).原 `unit-lowerfind`(62 案)隨本體移出.

## 〔delAll 與 find 之頂層語意〕(主控 2026-10-16 依使用者裁示寫入;全系列規格)

- **`delAll()` 不給條件就是全刪;給條件才是部分刪除.**「不給條件」指:未傳 find、傳 `undefined`、或傳空物件 `{}`——三者皆為全部(select 亦同).
- **傳了值但不是條件物件者一律 reject**(使用者裁示 B):`null`、陣列、字串、數值、布林、函數、Date、RegExp、Map、Set、類別實例等,以整批性錯誤 reject,不得視同 `{}` 而全刪.適用於所有接受 find 之函數.
- 規格出處:`<主控>\dspec\w-orm系列條件語法支援盤點.md` 〈一之一〉.本條未實作前,本套件之現況若與此不符,屬待修(排程第 33 項),不得以「現況如此」為由維持.
- **本套件實作狀態(run02,2026-10-17)**:已實作——`src/cvFind.mjs` 之 `cvFind`(原 `doFind`)僅接受 `undefined` 與一般物件;`select`、`delAll` 共用;`selectByPk`/`del` 之條件由主鍵值構成,不受影響.對應測試見〈條件(find)之支援範圍〉.

## 〔系列條件白名單〕(使用者 2026-10-17 裁示;主控寫入)

- 全文與定案細節在 `<主控>\dspec\w-orm系列條件語法支援盤點.md`〈一之三〉;本節為摘要,兩者不一致時以 dspec 為準.
- **只支援白名單,其他一律不支援(reject,整批性錯誤,不得靜默忽略)**:
  1. 頂層:未給、`undefined`、`{}` 為全部;其餘須為條件物件,否則 reject(〈delAll 與 find 之頂層語意〉).
  2. 欄位直接等值 `{欄: 純量}`,多欄隱含 AND.
  3. 欄位運算子 `$eq $ne $gt $gte $lt $lte`(純量)、`$in $nin`(純量陣列).
  4. 文件層 `$and`、`$or`(條件物件之陣列).
  5. 其餘(`$not $nor $regex $options $exists $where $expr $function $like $ilike $custom`、子查詢、欄位層 `$and/$or`、sequelize `Op` Symbol、函數值等)一律 reject.
- 純量型別、NULL 語意、空 `$in/$nin`、欄名文法、上限等細節由排程第 33 項審計提案、主控複審後定案,回寫 dspec 與本節.
- **delAll 之 JSDoc 須載明使用須知**(使用者 2026-10-17):不給條件(未給、`undefined`、`{}`)即刪除全部;傳非條件物件會 reject;白名單外運算子會 reject;delAll 須審慎使用、非必要不用.經 w-serv-webdata 資料通道呼叫者語意與本套件一致,不另加限制.
- 狀態:**本套件已於第 33 項批 1(2026-10-19)實作**——`cvFind` 第一步為 wsemi `cvOrmFind`(R11),支援範圍見〈條件(find)之支援範圍〉,破壞性變更見〈破壞性變更紀錄〉B28–B37;`delAll`/`select` JSDoc 與 README 〈Condition (find) whitelist〉〈Breaking changes〉已依 dspec 使用須知更新.
- 與 dspec〈一之三〉6. 之對照:純量(字串/有限數值含 -0/布林/有效 Date;bigint、Buffer、NaN、±Infinity、無效 Date、包裝物件、陣列、物件、函數、Symbol、RegExp、undefined reject;字串不含 NUL 與孤立代理)、null(僅欄位等值/`$eq`/`$ne`)、空集合(`$in:[]` 允許,`$nin:[]`、`$and/$or:[]`、`{}` 元素、`{}` 運算子物件 reject)、欄名(共用層 128 字元識別字文法、禁 `__proto__`;pg 再限 63 bytes 與 6 個系統欄名,`Infinity` 自第 58 項起為一般欄名)、上限(32/1000/10000/100000/128;pg 不下調,另有綁定參數 65535)、異常結構與一次讀取(wsemi)、錯誤格式與時序(`isClosed` 不適用本套件;檢核先於連線與送出 SQL)、單一擁有者(wsemi `cvOrmFind` + 案例表),皆已落實;`$ne`/`$nin` 遇 NULL 維持 SQL 式(分族不統一),布林 `$ne` 已改 SQL 三值.
