# 規則帳本:輸入之列

本檔為 `rulebook.md` 之分冊(2026-12-30 起,只搬移),總說明與索引見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依索引找到所在之檔.

## R26 值為 `undefined` 之欄、內容相同之判定、欄之取代(2026-12-26;S65–S67;統一規格〈insert〉〈save〉2026-12-26 增訂)

- S65 `insert`、`insertBulk`、`save` 之值為 `undefined` 之欄視為未給:新增之列為該欄之預設值或 `NULL`(不在 INSERT 欄單內,同句他列有給者為 `DEFAULT`);`save` 保留現值、不參與比對、不進 `SET`.JSON 欄內之巢狀 `undefined` 由驅動之 `JSON.stringify` 處置:物件之鍵不存入,陣列之元素存為 `null`.單一擁有者:`ownData`(`save` 之待寫入欄)、`colsOf`(INSERT 欄單).
- S66 `save` 之「內容相同」以**存入後之內容**判定,只比待寫入之欄,相同者 `nModified` 為 0.三處依序:
  1. 預讀後於 JS 端以 `isSameStored` 判定,只在能確定相同時成立(讀回值相等;JSON 欄之物件與陣列以將送出之文字比對,`json` 看鍵順序而 `jsonb` 不看,見 R33;其餘欄兩者皆為純量而文字相同),成立者不送寫入語句.日期字串等須由資料庫轉換者一律不在此判定.JSON 欄之字串先於相等比較即不判為相同:送入者為 JSON 文字,讀回者為字串之內容,`'5'` 與讀回之 `'5'` 相等而存入後為數字 5.
  2. `autoInsert` 為 `true`:`genUpsert` 之 `ON CONFLICT … DO UPDATE … WHERE ROW("$t"."k", …)::record *<> ROW(EXCLUDED."k", …)::record`,`EXCLUDED` 為已依欄型別轉換之值;相同者不更新、不回傳列.
  3. `autoInsert` 為 `false`:`genUpdate` 之 `update "t" as "$t" set … from (select "k", … from "t" where "pk" = $n for no key update) as "$o" where "$t"."pk" = $n returning ROW("$o"."k", …)::record *<> ROW("$t"."k", …)::record as modified`;轉換後之值於 `WHERE` 內無從取得,故相同者仍執行更新,只回報 `modified` 為 `false`.待寫入之欄有資料表所無者改送不比對之 `UPDATE`(`isKnown` 為 `false`),令錯誤訊息仍由 `SET` 回報而帶表名.
- 為何用 `*<>` 而不用 `IS DISTINCT FROM`:後者依型別之相等運算子,無此運算子之型別(`json`、`point`、`xml`)使語句失敗,且視 `citext` 之 `'A'` 與 `'a'`、`numeric` 之 `1.5` 與 `1.50` 為相同而遺失更新;`*<>` 比對內部表示.須 `::record`:兩個 `ROW()` 直接比對時運算子作用於各欄型別而不存在.
- 為何鎖定用 `FOR NO KEY UPDATE`:與更新非主鍵欄之鎖相同,不阻擋他交易以外鍵參照該列;他方正在更新同一列時待其完成後取其最新值,故回報不以舊快照判定.
- S67 給定之欄整個取代現值(`jsonb`、`json`、陣列欄皆同),不往內合併.
- 站點與盤點:`rg -n "genUpsert\(|genUpdate\(|isSameStored\(" src`(定義各 1 於 `cvWrite.mjs`,呼叫各 1 於 `save`);`rg -n "ownData\(" src/WOrmPostgresql.mjs`(定義 1、`checkKeys` 1、`save` 1);`rg -n "no column to update" src`(空).
- 測試:`unit-rowinput`(語句與回傳,假驅動)、`unit-cvwrite`(`genUpsert`、`genUpdate`、`isSameStored` 判定表)、`api-write-safety`〈undefined fields, the comparison with the stored content, and the unit of a row〉(35 組欄型別 × 值,兩種 `autoInsert`:同值為 0、他值為 1、`NULL` 往返;整欄取代;觸發器;他交易同時更新同一列).
- 已知限制:①`autoInsert` 為 `true` 而 `BEFORE UPDATE` 觸發器改寫寫入值者,以送入之值與現值比對,故可能更新一次而 `nModified` 為 1(`false` 者以觸發器改寫後之值比對);②預讀由驅動轉為 JS 值:`TIMESTAMPTZ` 之微秒與 JSON 內逾 2^53 之數字於讀回時已失去精度,以 `Date` 或 JS 物件給出且於 JS 端相等者視為相同而不寫;需要該精度者改以字串給出;③JSON 欄之現值為 JSON 之 `null` 而待寫入為 `null`(NULL)者,兩者讀回皆為 `null`,判為相同而不寫,該欄仍為 JSON 之 `null`.

## R27 一批之列、沒有資料、同批同主鍵(2026-12-26;S68–S71;統一規格 2026-12-26 增訂)

- S68 一批之列以陣列之元素為單位.本套件不補主鍵,故 `[row, row]` 而未帶主鍵者整批 reject(同單筆).
- S69 `[{}]`(唯一元素為沒有自有可列舉欄位之物件)為一列沒有主鍵之資料:`insert`、`insertBulk`、`save` 整批 reject,`del` 該筆 `ok:0` 並附 `err`.不在陣列內之單一 `{}` 為沒有資料.單一擁有者 `src/hasRows.mjs`(統一規格 T15.2;一列之形狀見 R31):wsemi `isearr` 視 `[{}]` 為空陣列,故不得直接以 `iseobj`、`isearr` 作入口判定.
- S70 沒有資料時仍檢核選項,與有資料時相同:`save` 之 `option` 與 `option.autoInsert`、`insert` 之 `option` 與 `option.returnList` 不可讀者 reject.不可讀之 `data` 先於選項回報(`save`).本套件無以選項給予之連線實例或交易.
- S71 `save` 同批同主鍵者依輸入次序逐筆執行,以最後一筆為準,較後者未給之欄保留較前者所寫之值;與前一筆寫入後之內容相同者 `nModified` 為 0.

  | 入口 | [row, row] 未帶主鍵 | 值為 `undefined` 之欄 | `[{}]` | 沒有資料時之選項 | 同批同主鍵 |
  |---|---|---|---|---|---|
  | `insert` | 整批 reject | 預設值或 `NULL` | 整批 reject | 檢核 `option`、`option.returnList` | 只有首筆寫入(規格〈insert〉) |
  | `insertBulk` | 整批 reject | 預設值或 `NULL` | 整批 reject | 無選項 | 整批 reject(規格〈insertBulk〉) |
  | `save` | 整批 reject | 新增同左,更新者保留現值 | 整批 reject | 檢核 `option`、`option.autoInsert` | 依序,最後一筆為準 |
  | `del` | 逐筆 `ok:0` | 不使用 | 該筆 `ok:0` | 無選項 | 第二筆 `nDeleted` 為 0 |

- 盤點:`rg -n "hasRows\(" src/WOrmPostgresql.mjs`(呼叫 4 處,四個寫入入口各 1);`rg -n "!iseobj\(data\) && !isearr\(data\)" src/WOrmPostgresql.mjs`(空).
- 測試:`unit-rowinput`、`unit-readable-probe`、`api-write-safety`(同 R26 之區塊,與〈own non-enumerable pk and prototype-only pk〉).

## R28 位元組、Blob、JSON 欄之陣列(2026-12-26;S72–S74;2026-12-27 增 S75–S80)

- 理由:驅動只認 `Buffer`、型別陣列與 `DataView` 為位元組,其餘物件以 `JSON.stringify` 送出,陣列一律以 PostgreSQL 陣列之文字送出;故 `ArrayBuffer`、`SharedArrayBuffer`、`Blob` 靜默存成 `{}`,JSON 欄之 `[]` 靜默存成 `{}`,其餘陣列被資料庫拒收.
- S72 列之**第一層**欄位值為 `ArrayBuffer`、`SharedArrayBuffer` 者,寫入前換為同一段記憶體之 `Buffer`(`bytesToBuffer`,於 `checkData` 與 `save` 之檢核迴圈,檢核通過後、連線之前);`save` 之比對與事件之 `data` 皆用換算後者.型別陣列與 `DataView` 由驅動以其所指之範圍送出,本套件不轉換.不改寫輸入之列(無法複製者即為呼叫端之物件),有異動者另建新物件(`cvFields`;S74 之 `jsonArrays`、R33 之 `jsonTexts` 同),並帶同自有不可列舉之屬性:即 R32 遮蔽存取器者,該物件其後交給事件.
- S73 第一層欄位值為 `Blob`(含 `File`;以執行環境之全域類別 `instanceof` 判定)者明確失敗(`blobColOf`,`rowErrOf` 之最後一項,故主鍵、欄名與字串之檢核先於它):`invalid data: a Blob can not be stored at [data[<k>].<欄>]`;`insert`、`insertBulk` 整批 reject 而不連線,`save` 該筆 `ok:0`.自帶 `toPostgres` 或 `toJSON` 者以其回傳值存入,不在此列.其他實作(如 jsdom)之同名物件沒有全域類別之原型,為一般物件而依物件存入;不改以內部槽判定:每一欄值皆須判定,十萬列各 8 欄由約 0.02 秒增為約 5 秒;亦不改看標籤:不複製而仍為原物件者(R32),讀取標籤會執行其原型上之存取器.
- S74 JSON、JSONB 欄(含以其為基底之 domain)收到之陣列以 JSON 存入(`jsonArrays`,以 `toPostgres` 包裝,序列化之失敗與物件值同由接縫回報);其餘型別(`integer[]`、`text[]`、`jsonb[]` 等)照驅動原行為.欄型別之來源:`save` 取自預讀結果之 `fields`,不另送語句;`insert`、`insertBulk` 於 `insertBatches` 之 `BEGIN` 之前送 `select * from "表" limit 0`,**只在有陣列值或位元組值時**(`needTypes`;S74–S76 共用同一句).該句失敗者整批 reject.資料表所無之欄不在 `fields` 內,不轉換亦不檢核,由寫入語句回報.事件之 `data` 為原陣列.
- S75 數值、日期、時間、布林欄(含以其為基底之 domain;型別全集為 `cvWrite.mjs` 之 `oidsNoBytes`)收到位元組值(`Buffer`、型別陣列、`DataView`、`ArrayBuffer`、`SharedArrayBuffer`)者明確失敗(`unfitOf`):`invalid data: bytes can not be stored at [data[<k>].<欄>]`;`insert`、`insertBulk` 於 `BEGIN` 之前整批 reject,`save` 該筆 `ok:0`,同批他筆照常.驅動以二進位格式送出位元組值,伺服器依該型別之內部格式解讀,長度恰合者靜默存成他值(`Buffer.from('1234')` 於 `INTEGER` 為 825373492).原已由伺服器以長度不合拒絕者一併改為本訊息,免同一輸入依長度而得不同結果.
- S76 `BYTEA` 欄(含以其為基底之 domain)收到陣列者明確失敗:`invalid data: an array can not be stored at [data[<k>].<欄>]`,處置同 S75.驅動以 PostgreSQL 陣列之文字送出,原靜默存成該文字之位元組.字串依 PostgreSQL 之 `bytea` 輸入語法(`\x…` 為十六進位,其餘為文字),`null` 為 `NULL`,皆不變.
- S77 S73、S75、S76 之訊息指出該筆之索引與欄名(該筆第一個不可存入者;與 `w-orm-reladb`、`w-orm-mdb` 同一格式),不回顯值;欄名為呼叫端之資料鍵,其控制字元換為 `?`(`getUnfitMsg`)。欄型別由 `columnTypes` 建成對照表後查找(R34)。
- S78 寫入之欄名(第一層自有可列舉而值非 `undefined` 之鍵)逾 63 位元組(UTF-8)者明確失敗:`invalid data key: column name is too long (> 63 bytes) at [data[<k>].<invalid key>]`(不回顯鍵名);`insert`、`insertBulk` 整批 reject 而不連線,`save` 該筆 `ok:0`。伺服器將過長之識別字截為前 63 位元組而只發 NOTICE,恰有該名之欄者即被寫入,S75 之型別檢核亦因欄名對不上而失效。於 `rowErrOf` 判定(良構之後、S73 之前)。上限之單一擁有者為 `buildSql.mjs` 之 `isLongName`,`dialectPg.checkColumn`(`find`、`order`、`save` 之 `autoInsert:false`)與 `createTable` 之表名同用;`autoInsert:false` 者照既有規則(W2)整批 reject。
- S79 寫入途中發出之逐筆事件(`save` 之 `change` 與 `error`、`del` 之 `error`)所帶之列為獨立之複本(`copyForEvent`),含位元組值之內容:訂閱函數改動之,不影響同批其後之各筆、整批事件與呼叫端之值。另建後再遮蔽一次(R32),訂閱函數讀取原型上之存取器得 `undefined` 而不執行。不用 lodash 之 `cloneDeep`:打包後之 dist 以 `buffer.slice()` 複製 `Buffer` 而與原值共用記憶體(直接使用 src 時則否),`SharedArrayBuffer`、`BigInt64Array`、`BigUint64Array`、`Float16Array` 原樣交回。一般物件之列以其自有可列舉欄位另建後換回原型:以賦值複製者(lodash)會呼叫原型上之同名 setter,事件內之列即少了該欄(補入之主鍵)。
- S80 呼叫端所給之資料(`cloneInput`)與 `select` 之快取(`setCache`、`getCache`)以 wsemi 之 `cloneData` 複製(前者另經 `copyRows`,R32),含位元組值之內容:呼叫端於呼叫後改動原 `Buffer` 等,不影響送出者;改動 `select` 所得之列,不影響其後由快取回傳者。不用 `cloneDeep` 之原因同 S79。`emitChange` 之結果(`cloneDeep(res)`)只含筆數與文字,不在此列。
- 自帶 `toPostgres` 之物件不檢核:為驅動之自訂出口,照其回傳值送出。查得欄型別之後、寫入之前欄型別被他連線變更者,以變更前之型別判定(README 已載:寫入期間不要變更欄型別)。
- 位元組值於其餘型別不檢核:文字類(`TEXT`、`VARCHAR`、`CHAR`、`NAME`、列舉、`XML`、`JSON`)為其 UTF-8 文字,不是合法 UTF-8 或含 NUL 者由伺服器拒絕;`UUID` 之 16 個位元組即該識別碼;`JSONB`、`INET`、`BIT`、幾何、範圍、陣列等型別依內部格式解讀,格式不合者由伺服器拒絕(實測表見〈已知限制〉③).
- 物件或陣列**之內**之位元組值不轉換,存入 `JSON.stringify` 之結果(README 已載).
- 盤點:`rg -n "bytesToBuffer\(|blobColOf\(|needTypes\b|unfitOf\(|jsonArrays\(" src`(定義各 1 於 `cvWrite.mjs`;使用:`bytesToBuffer` 2、`blobColOf` 1、`needTypes` 1、`unfitOf` 2、`jsonArrays` 1〔`insertBatches`;`save` 用 `jsonTexts`,R33〕).S75、S76 之站點為 `insertBatches`(`insert`、`insertBulk` 共用)與 `save` 逐筆取得 `fields` 之後各 1.新增以綁定參數寫入資料值之路徑須經同組函數.`rg -n "copyForEvent\(v\)" src/WOrmPostgresql.mjs`(7 處:`save` 5、`del` 2)且 `rg -n "\[cloneDeep\(v\)\]" src`(空);`rg -n "isLongName\b" src`(7 行:`buildSql.mjs` 定義 1、使用 1;`cvWrite.mjs` 匯入 1、使用 1;`WOrmPostgresql.mjs` 匯入 1、使用 1、註解 1).
- 測試:`unit-rowinput`(六個 describe,含 S77 之欄名、S78 之 63 與 64 位元組〔含多位元組字元〕、S79、S80 之複本,後者另以子行程造出打包後之條件;假驅動:綁定值、語句數、事件、批次重做)、`unit-cvwrite`(`isSameStored` 判定表)、`api-write-safety`〈bytes, Blob, and arrays in JSON columns〉(20 種位元組 × 6 條寫入路徑,8 種陣列 × 6 條,domain、schema、不可序列化者;S75 之 15 種型別(含 domain)× 12 種位元組值,S76,S78 以真資料表驗他欄不被寫入,文字類與 `UUID` 照原行為者).
- 已知限制:①(已解除,見 S80);②(已解除,2026-12-29)他領域(如 `vm`)之 `ArrayBuffer`、`SharedArrayBuffer` 於複製時改為本領域者(R32),故其後以 `instanceof` 判定即可;③S75 只及於數值、日期、時間、布林型別:`INET`、`CIDR`、`MACADDR`、`POINT`、`BIT`、`VARBIT`、`PG_LSN`、範圍與陣列型別收到長度恰合內部格式之位元組值者,仍存成其所解讀之值(實測:6 個位元組於 `MACADDR`、16 個於 `POINT`、8 個於 `PG_LSN`);④物件、數字、布林、日期於 `BYTEA` 欄存其文字之位元組(驅動之行為,未改).

## R33 `save` 之 JSON 欄:序列化恰一次,比較與送出為同一份文字(2026-12-29)

- `json`(oid 114)、`jsonb`(oid 3802)欄之物件與陣列以 `JSON.stringify` 序列化恰一次(`jsonTexts`,以 `toPostgres` 包裝),比較與送出皆用該份文字;帶 `toJSON` 者於一次 `save` 只被呼叫 1 次,以其回傳值判定是否相同.
- `json` 保留文字而看鍵之順序:將送出之文字與「現值再序列化之文字」全等才判為相同;`jsonb` 不看順序.現值經驅動解析後再序列化,故空白與數字之寫法(`1.0`、`1`)不視為不同.
- 自帶 `toPostgres` 函數者交驅動,不判為相同.無法序列化者(循環、`bigint`)於驅動取值時才拋出,訊息與通道同由驅動序列化者.
- `insert`、`insertBulk` 沒有比較,物件由驅動序列化,陣列依 R28 S74.列不存在而 `autoInsert` 為 `false` 者不序列化.
- 盤點:`rg -n "JSON\.stringify\(" src/cvWrite.mjs`(3:`jsonArrays`、`jsonTexts` 之包裝、`isSameStored` 對現值);`rg -n "jsonTexts\(" src/WOrmPostgresql.mjs`(1).
- 測試:`unit-jsoncol`、`unit-cvwrite`(`isSameStored` 判定表)、`api-write-safety`〈JSON columns compared by the text that is sent…〉.
- 已知限制:現值由驅動以 `JSON.parse` 解析,整數形之鍵(`'1'`、`'2'`)之順序與重複之鍵於解析時已失去;只在這兩點上與現值不同者判為相同而不寫.
