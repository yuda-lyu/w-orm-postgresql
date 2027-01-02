# 狀態(現況)

本檔記當前已開發功能之最新狀態(各功能做到哪裡、對應之規則帳本條目與測試檔、已知缺口與待辦、最近一次驗證),**只記現況、不寫過程**(過程寫入 `sgud/exp/experience.md`);藍圖(程式碼須長成什麼樣)在 `sgud/rule/rulebook.md`.接續工作先讀本檔.

- 套件:`w-orm-postgresql`(版本號與發布由主控處理,本檔不記);相依 `wsemi` `^1.9.137`(目前安裝 1.9.137;`pg` 8.23.1、`knex` 鎖 3.3.0;`order` 之一般物件判定用 `isPlainObj`,自 1.9.91 起,第 789 項);≥ 1.9.33 起 `getDiagBriefErr` 之 `types` 另以建構子名比對,真驅動 `DatabaseError` 才列為 `DatabaseError`;≥ 1.9.69 起(2026-11-19,W-20:判斷函數只收原始值,字串包裝物件不是字串;作 `opt.url|db|cl` 者與 `5`、`{}`、`''` 同為給了而無效,建構時拒絕,見規則帳本 R29).
- 全部測試:`npm test`;各 `api-` 檔自建 docker 容器(`test/tools/pgContainer.mjs` 之 `PORTS` 登錄,埠序號 0–9 已全用〔8 為 `worm-test-pg-clienterr`、9 為 `worm-test-pg-returnlist`,埠 8451–8460〕,再增須擴 `PORT_COUNT`),不動使用者既有容器 `postgresql-worm`、`mssql-worm`.

## 功能現況

| 功能 | 規則帳本 | 測試檔 | 狀態 |
|---|---|---|---|
| find 白名單(wsemi `cvOrmFind` → `lowerFind` IR → knex 建句 + 輸出驗證)、order | R1–R3、R11–R14、R6 | `unit-cvfind`、`unit-sqlbuild`、`unit-irsemantics`、`api-find`、`api-find-whitelist`、`api-matrix` | 完成 |
| **`insert(…, { returnList: true })` 逐筆結果以資料庫判定為準**(**方案 B**,pg1205b,2026-12-15,使用者裁示 1:各批照常送出 `INSERT … ON CONFLICT DO NOTHING`〔語句與 `returnList:false` 逐字相同,無 `RETURNING`〕,以該批 `rowCount` 判定:= 批筆數 → 全 1、= 0 → 全 0〔皆不多送語句〕;任一批為部分插入 → 立即 `ROLLBACK`、新 `BEGIN`、依輸入序逐筆送單列 `INSERT … ON CONFLICT DO NOTHING`,各句 `rowCount`(1/0)為該筆結果,全部成功才 `COMMIT`,結果取自實際提交之交易;失敗皆於 COMMIT 之前 `ROLLBACK` 後 reject〔`rowCount` 不可用為固定訊息 `invalid insert: can not match the inserted rows to the input`,僅此一用途〕;COMMIT 成功後逐筆結果已算定;pg1205 之文字回比方案〔`listOfInserted`、`MAX_MATCH`、`isTextRows`、`pgq` 之 `rowMode`〕已移除,其 M5 五類限制〔型別修飾欄、有損 `::text`、改鍵觸發器等〕隨之消失並轉為一般通過案;**行為改變**:混合批之語句數與輸入筆數同階、語句級觸發器次數隨之而變、第一次交易之列級觸發器與 `nextval` 已先發生〔README 〈Breaking changes〉已載〕;`returnList:false` 之語句與結果不變;主鍵欄型別 × 輸入寫法矩陣 598 格,0 格不符〔pg1205 修前 121 格、舊比對方案 5 案〕) | R20、R8、R7 | `unit-returnlist-seq`(Q1–Q6,假驅動語句序列;Q6:單列有值鍵數逾 65535 於送出該列所在之批之前以固定訊息 `invalid insert: too many columns` reject〔其前已送出之批隨交易 `ROLLBACK`〕,僅 `returnList:true`)、`api-returnlist-pk`(M1 矩陣、M2 併發、M3 觸發器、M4 大批次〔含 1000 欄表之多批混合〕、M5 五案、M7 重做之觸發器行為,真 PostgreSQL)、`api-write-safety`(語句文字:returnList 之 INSERT 與 `returnList:false` 逐字相同、無 `::text`) | **完成(2026-12-15 pg1205b),待主控複審與發布**;README〈`insert` with `returnList: true`〉與〈Breaking changes (per-input result of `insert`, `createTable` types, fixed wording)〉已載 |
| **逾時:資料庫或網路不回應時,每次呼叫於期限內落定**(`opt.connectTimeoutMs` 預設 30 秒、`opt.queryTimeoutMs` 預設 5 分鐘〔每句,由伺服器之 `statement_timeout` 執行,客端多 5 秒為後備〕、關閉 5 秒;伺服器取消者 `57014` 確定未生效,客端逾時者 `code` 為 `TIMEOUT` 而寫入結果不明;逾時即銷毀 socket,其後之語句不再各等一次;連線階段以任何原因失敗〔認證失敗、機制或 TLS 不受支援等〕者亦先銷毀 socket 再拋原錯誤) | R24 | `unit-timeout`(真驅動對本機假伺服器,T1–T9;`test/tools/fakePgServer.mjs`、`timeoutScenario.mjs`、`connFailScenario.mjs`)、`api-write-safety`〈a statement that waits longer than …〉(真 PostgreSQL:鎖等待、上限之優先序) | **完成(2026-12-24 op1534),待主控複審與發布**;README〈Timeouts, retries and concurrent calls〉 |
| **關閉連線失敗不影響操作之結果**(pg1205b 起寫入成功者,op1534 起八個函數皆是:`pgClose(client, mode)` 永不拋錯,失敗走診斷 `client end failed`;操作已失敗者 reject 自身之錯誤並發 1 次 `error` 事件;讀取類回已收到之列) | R23、R18 站點 4、22 | `unit-end-after-write`(E1–E5)、`unit-diagerr`(F4)、`unit-diaglog`(`diag(` 恰 4 站)、`unit-timeout`(T3)、`api-returnlist-pk`(M6,真 PostgreSQL) | **完成(2026-12-24 op1534),待主控複審與發布** |
| **失敗與事件之回報形狀**(op1534:一律以錯誤物件 reject〔含 `delAll`、`createTable`〕;事件訊息與逐筆 `err` 恆為非空字串,取不到者 `unknown error`,`AggregateError` 自身有訊息者只取之、無訊息者為其各項之訊息;建構驅動失敗同連線失敗通道;驅動未送出之語句為失敗 `query returned no result`;`change` 之 `res` 為複本;`save` 之 `autoInsert` 只有 `false` 關閉) | R25、R24 S60、R18 站點 1、15、16 | `unit-diagerr`(F1、F3、F7、F8)、`unit-end-after-write`(E6、E7)、`unit-readable-probe`(autoInsert)、`unit-clienterr`(C2)、`api-diaglog` | **完成(2026-12-24 op1534),待主控複審與發布** |
| **一批之列、`undefined` 欄、`save` 之內容相同**(統一規格 2026-12-26 增訂:`[{}]` 為一列沒有主鍵之資料;空批仍檢核 `option`;同批同主鍵依序套用;`undefined` 欄視為未給;`nModified` 以存入後之內容判定,由資料庫以記錄比對,相同者不執行更新;給定之欄整個取代現值) | R26(S65–S67)、R27(S68–S71)、B73–B76 | `unit-rowinput`、`api-write-safety`、`unit-cvwrite`、`unit-readable-probe`、`unit-cache-race` | **完成(2026-12-26),待主控複審與發布** |
| **位元組值、Blob、JSON 欄收到陣列**(列之第一層欄位值:`ArrayBuffer`、`SharedArrayBuffer` 換為同一段記憶體之 Buffer 再送出與比對;`Blob`、`File` 以固定詞彙拒絕;`json`、`jsonb` 欄之陣列以 JSON 文字送出,欄位型別只在有陣列值時於同一連線多查一句;`json`、`jsonb` 欄之字串一律送出,由資料庫判定) | R28(S72–S74)、R26、B77–B80 | `unit-rowinput`、`unit-cvwrite`、`unit-diagerr`(F7b)、`api-write-safety`〈write: bytes, Blob, and arrays in JSON columns (R28)〉 | **完成(2026-12-26),待主控複審與發布** |
| **數值、日期、時間、布林欄之位元組值,`BYTEA` 欄之陣列:明確失敗**(原由伺服器依該型別之內部格式解讀,長度恰合者靜默存成他值;`invalid data: bytes can not be stored at [data[k].<欄>]`、`invalid data: an array can not be stored at [data[k].<欄>]`,`Blob` 之訊息亦同此格式;逾 63 位元組之資料鍵明確失敗;寫入途中之事件所帶之列為獨立之複本;有位元組值之 `insert`、`insertBulk` 於同一連線多查一句欄位型別,與陣列值共用) | R28(S75–S79)、B81–B84 | `unit-rowinput`、`unit-sqlbuild`、`api-write-safety`〈write: bytes, Blob, and arrays in JSON columns (R28)〉 | **完成(2026-12-27;晚於 1.0.110),待主控複審與發布**;不檢核之型別見 R28 已知限制③④ |
| **快取不放回舊值**(op1534:`cacheGen` 世代計數;`save`、`del` 逐筆事件之前即清快取);每個實例最多 100 組,超過者移除最早放入者 | R4 | `unit-cache-race`(G1–G4)、`unit-workload` | 完成(上限為 2026-12-29) |
| `change`、`error` 經 wsemi `evEmit` 派發:每個訂閱函數皆被呼叫,拋錯與 `async` 拒絕各輸出一次診斷 | R30 | `unit-eventsend` | 完成(2026-12-29) |
| 批次之元素須為物件,否則整批拒絕;原型上之存取器不執行;他領域之內建值同本領域(含 `Date` 主鍵);呼叫當下之快照 | R31、R32、R35、R5 | `unit-rowshape`、`unit-copyrows`、`api-write-safety` | 完成(2026-12-29) |
| 列之判定、位元組值之複製、存取器之遮蔽、選項之檢核用系列共用檔 `src/hasRows.mjs`、`src/copyBytes.mjs`、`src/hideAccessors.mjs`、`src/chkStoreOpt.mjs`(統一規格 T15,各套件逐位元組相同,不得單獨改);六種寫入之每個事件所帶之列皆已遮蔽 | R31、R32、R28(S72、S73、S79)、R29 | `unit-hasrows`、`unit-copybytes`、`unit-hideaccessors`、`unit-chkstoreopt`、`unit-copyrows`、`api-write-safety` | 完成(2026-12-31;晚於 1.0.114) |
| `save` 之 JSON 欄:序列化恰一次,比較與送出為同一份文字;`json` 比文字,`jsonb` 不看鍵順序 | R33 | `unit-jsoncol`、`api-write-safety` | 完成(2026-12-29) |
| 工作量與欄數、列數成正比:欄型別對照表只建一次,分批以列數與欄名聯集之乘積累計 | R34 | `unit-workload` | 完成(2026-12-29) |
| **`createTable` 型別推定**(pg1205:int32 外 int64 內〔開區間,不含 ±2^63;`String(-(2**63))` 為 `-9223372036854776000` 逾 int64 下界〕`BIGINT`;逾 int64〔含 ±2^63〕、±Infinity、NaN、非整數 `DOUBLE PRECISION`;真 Date `TIMESTAMPTZ`〔無效 Date 於 createTable 即 `invalid createTable: invalid date value at [i]`〕;ISO 字串須為實際存在之時刻才 `TIMESTAMPTZ`,其餘字串 `TEXT`;BIGINT 讀回為字串;主鍵名須為樣本之鍵,否則連線前拒絕) | R21、R9 | `unit-createtable-types`(Y1–Y7)、`api-returnlist-pk`(T1 型別對照真資料庫) | **完成(2026-12-15),待主控複審與發布**;README〈`createTable` column types〉已載 |
| **訊息不回顯呼叫端輸入**(pg1205:`obj[<值>] is not an effective object` → `invalid createTable: sample is not an effective object`;`can not select by find|pk[…]` → `can not select by find|pk`;欄名與運算子名之定位資訊維持) | R22 | `unit-createtable-types`(Y5)、`unit-diagerr`、`unit-readable-align`、`unit-readable-probe`、`test/tools/diagGolden.json`(4 字串改為固定詞彙,意圖內之變化) | **完成(2026-12-15),待主控複審與發布** |
| **`order` 之一般物件判定改用 wsemi `isPlainObj`**(第 789 項,2026-12-01;自寫匯出 `isPlainObject` 已刪;只看原型〔含他 realm〕、不讀 `Symbol.toStringTag`、不觸發 `get`;7 種非常規 `order` 行為改變,見 R3、B58–B60) | R3、R19 已知限制 6、S43 | `unit-cvfind`〈cvOrder: the plain-object judgment is wsemi isPlainObj〉、`unit-readable-align` A2(改斷言)、`api-find-whitelist` S10(陷阱鉤子改為任何讀取) | **完成(2026-12-01),待主控複審與發布**;README〈Breaking changes (`order` judged by its prototype)〉已載 |
| 主鍵值(只讀自有屬性)、寫入路徑、DDL/ON CONFLICT/RETURNING 引用 | R5、R7、R9、R10、R8 | `api-write-safety`、`api-postgresql`、`unit-cvwrite` | 完成 |
| 決定儲存位置之設定(`opt`、`opt.url`、`opt.db`、`opt.cl`)給了而無效者建構時拋錯,不改用預設;未給(`undefined`、`null`)者取預設;資料庫一律為 `opt.db` 所給者,依字面使用;`opt.url` 可接連線參數,未以 `postgresql://` 等開頭者與於主機之後另有路徑者建構時拋錯;`opt.db` 與 `opt.cl` 之各段名稱逾 63 位元組者建構時拋錯,`createTable` 之表名同此長度 | R29(S81–S88)、B85–B91 | `unit-storeopt`(工具 `test/tools/storeOptCases.mjs`、`storeOptWatch.mjs`)、`unit-dbname`、`api-wellformed`〈opt.db is used literally …〉 | 完成(2026-12-27;晚於 1.0.111) |
| 字串良構(孤立代理、NUL;wsemi `chkOrmStr`/`chkOrmData`) | R17 | `unit-wellformed`、`api-wellformed` | 完成 |
| 測試容器與埠 | R15 | `api-container-cleanup` | 完成 |
| **連線中斷之吸收與交易語句經 `pgq`**(第 162 項:`pgClient(mode)` 建立 client 即掛 `error` 監聽,吸收後經 `diag('client error', { mode, ...diag.brief(e) })` 輸出安全摘要,該次操作以驅動令其後語句 reject 之既有失敗通道回報;`insertBatches` 之 `BEGIN/COMMIT/ROLLBACK` 改 `pgq(…, [])`) | R18 站點 19、R8 | `unit-clienterr`(C1–C4,假驅動)、`api-clienterr`(真後端 + 獨立子行程)、`api-write-safety`(汙染情境 4 案、無字串語句)、`unit-diaglog`(`diag(` 站點恰 4〔pg1205b 增 `client end failed`〕) | **完成(2026-10-31),待主控複審與發布**;README〈Breaking changes (connection interruption, transaction statements)〉已載 |
| **讀取即拋錯之輸入依原失敗通道拒絕;主鍵給了而無效之處置**(第 557 項,2026-11-20;wsemi `chkReadable`〔wsemi ≥ 1.9.70〕:資料容器〔insert/insertBulk/save/del 之 data、createTable 樣本〕、option 與 `option.returnList`、selectByPk 之 pk、order、createTable 之 `cl`/`pk` 引數、建構 opt 與成員,判斷函數回 false 後探針;不可讀者寫入入口與 selectByPk 為 error 事件恰一次〔data 為 null〕後 reject、建構為同步 throw,訊息 `invalid <名稱>: must be a readable value`;可讀而型別不符者不變;型別化主鍵〔number、boolean、真 Date〕照舊有效。**對齊輪(oro557e2,同日)**:A2 存取器拋錯〔建構 `opt.<鍵>`、`option.returnList|autoInsert`、createTable 樣本之成員與陣列 `[0]`〕、A3 複製階段之巢狀不可讀值〔含第 2 份檢核複本;`cloneInput` 單一擁有者〕、`order` 之 symbol 鍵描述子拋錯,一律轉固定詞彙不轉出拋出者之文字;A4 error 事件 `data` 為 null 由 `emitError` 單點判定〔`mkReadErr`/`isReadErr`〕;A1、A5、A6 修前已合,以測試釘住) | R19(S31–S42)、R18 站點 7、8、21(`Promise.reject` 25) | `unit-readable-probe`、`unit-readable-align`(A1~A6)、`unit-pk-given`、`unit-diaglog`(站點計數)、`unit-diagerr`(F5、F6)、`api-write-safety`〈S5〉〈R19〉 | **完成(2026-11-20),待主控複審與發布**;規則一(給了而非字串即拒絕)對本套件之型別化主鍵不適用,主控已裁維持(07:0x,共同規則一第 6 點) |
| **診斷輸出與對外錯誤值遮罩**(wsemi `getDiag`/`getDiagSecrets` 單一擁有,本套件只宣告秘密來源 `opt.url`+連線字串、`codes:['sqlstate']`、`types:['DatabaseError']`、`safeKeys:['mode']`;預設只輸出標籤與摘要,真驅動 `DatabaseError` 之 `errType` 為 `DatabaseError`;reject、`error` 事件之訊息、`save`/`del` 逐筆 `err` 之外來值經驅動接縫 `diag.err` 遮憑證;自身固定詞彙錯誤不遮) | **R18**(S26–S30) | `unit-diaglog`(wsemi 語料 wire 子集接線〔含 C01b:自帶 name 之驅動錯誤〕、選項、單一出口與站點盤點)、`unit-diagerr`(站點矩陣 F1–F6、固定詞彙原樣 O1–O16)、`api-diaglog`(真驅動:PG-R3、後端回顯、`DatabaseError` 類別名嚴格斷言;回傳契約 golden 5 組選項) | **mig-pg 完成(2026-10-29)、第 187 項 a-pg 修正輪完成(2026-10-30);wsemi 1.9.116 語料 wire 案 R28(錯誤持有共用之連線資源,副本內換為 `[Object]`)已登錄為適用(2026-12-17 r28b,只增測試),待主控複審與發布** |

## R18 診斷輸出現況(第 153 項、第 161 項)

- `src/getDiag.mjs` 已刪;實際 console 出口只有 wsemi 之 `getDiag`;本套件之 `diag(` 站點 4 處(`emitChange`/`emitError` 之 catch:`change handler threw`、`error handler threw`;`pgClient` 之 `client error`〔第 162 項〕;`pgClose` 之 `client end failed`〔pg1205b,R23〕),safe 為 `{ mode, ...diag.brief(e) }`,預設 stdout `console.log`;`logDetail:true` 輸出 `console.log(label, 遮罩後細節)`;`funLog(label, safe, detail)` 取代 console.
- 驅動呼叫(`new PgClient`、`connect`、`query`、`end`)經 `pgClient`、`pgConnect`、`pgRun`、`pgEnd` 接縫,外來值於接縫經 `outErr`(程式碼 2 處:`pgClient`、`pgWait`;其內 `diag.err` 遮值,並記下「原值之文字再遮罩」供 `error` 事件與逐筆 `err` 使用,兩者因此一致);使用端程式碼拋出之值(`cloneDeep`、`createTable` 讀樣本)自第 557 項對齊輪起轉固定詞彙(站點 7、8、21),不經 `diag.err`;本套件自身之固定詞彙錯誤不遮.站點全集與處置見規則帳本 R18 站點表(22 列,無空白格;pg1205b 增站點 22).
- 回傳契約:無憑證之值與修改前相同,`diagGolden.json` 未重產且全綠;含憑證者(PG-R3:畸形網址之 `getaddrinfo ENOTFOUND <片段>`、後端回顯等於密碼之資料值)為預期之行為變化,README〈Breaking changes〉已載.
- README 已含〈Diagnostic output (`logDetail`, `funLog`) and error values〉與〈Breaking changes (diagnostic output and error values)〉;JSDoc 已更新.

## 已知缺口與待辦

- **待主控裁示**:
  1. 回顯呼叫端自身輸入之訊息:pg1205(2026-12-15)已把 `createTable` 之 `obj[<值>] is not an effective object`、`can not select by find|pk[…]` 改為固定詞彙(R22);其餘回顯為 `cvFind`/`cvOrder` 之欄名與運算子名(定位資訊,另案 PG12)與使用端 hook 訊息,目前不遮憑證(屬回傳契約,視為自身訊息);是否也須遮,見帳本 R18 已知限制 1.
  (原第 2 點〔`client.on('error')` 未掛、`BEGIN/COMMIT/ROLLBACK` 不經 `pgq`〕已於第 162 項解決.)
  4. 〔使用者已裁:方案 B,pg1205b 已做〕`insert` returnList 之「以 `RETURNING "pk"::text` 映回輸入序」方案限制(型別修飾欄、有損 `::text`、改鍵觸發器、跨批併發刪除):已改為混合批時 `ROLLBACK` 後逐筆單列 `INSERT … ON CONFLICT DO NOTHING` 以 `rowCount` 判定(R20),五類限制消失、M5 五案轉為一般通過案.
- **第 557 項之裁示與待裁示**:
  1. 〔主控已裁:維持〕共同規則一「給了而非字串即拒絕」:本套件無 `autoGenPk`、主鍵欄位型別化,number(非 NaN)、boolean、真 Date 為有效主鍵(README、R5、`api-matrix`),給了而無效者本就全拒(`unsupported primary key value`),故只核實並釘住,未改為「非字串一律拒絕」(改則型別化主鍵全廢);詳見帳本 R19 規則 6.
  2. 〔主控已裁:沿用,第 560 項另議〕`find` 不可讀之訊息沿用 wsemi `cvOrmFind`(`invalid find: an exception was thrown while reading the condition at [find]`),與 `must be a readable value` 措辭不同.
  3. 〔主控已裁:維持現況(2026-12-15 pg1205 派工書:A4 範圍不變,error 事件 `data` 於可讀而無效者仍為呼叫端給的 `arr`)〕A4 之範圍:`createTable` 讀取**可讀而無效**之引數(表名不合、主鍵名不合、欄名不合、樣本非有效物件如 `5`)之整批拒絕,error 事件 `data` 仍為呼叫端給的 `arr`(僅「不可讀」者為 `null`;與 w-orm-lowdb 參考實作 `isReadErr ? null : data` 同形);若須「入口階段一律 null」須另裁(會改既有釘住之 `unit-readable-probe` 〈readable but not a valid sample〉).帳本 R19 已知限制 3、S40.
- 逾時與連線之已知限制(帳本 R24 末):連線字串自帶之 `statement_timeout` 只改變伺服器端之上限;經 PgBouncer 者依其文件處置而未以真代理實測;驅動解析內容截短之訊息時可能陷入同步迴圈或拋出未捕捉之例外,期限無從涵蓋.
- 第 162 項之已知限制:驅動只在無進行中語句時於 client 發 `error` 事件(有進行中語句時錯誤交給該語句,本來就不崩潰);監聽輸出走 stdout(與既有二站一致,無 stderr 站),依賴 stderr 內容或「崩潰後由監督程式重啟」之使用端行為會改變(README 已載).
- 發布、版本號由主控處理.

## 範圍外發現(未改)

- **`save` 之 UPSERT 帶 `RETURNING (xmax = 0)`** 以判定新增或更新,不在 `returnList` 規則範圍(使用者裁示 3),語意與觸發器、並行之關係未評估.
- **`insertBulk` 之單列有值鍵數逾 65535** 仍照送(由 PostgreSQL 拒收),`returnList:false` 之 `insert` 同;只有 `returnList:true` 加固定詞彙守門(R20 S51).
- **`save` 之更新不偵測他人之改動**(同一列同一欄後寫者勝,無版本欄比對)、**`del`、`save` 逐筆之 `err` 只有文字而無 `code`**:為現行契約,README〈Timeouts, retries and concurrent calls〉已載;是否擴充屬另案.

## 最近一次驗證

`order` 與欄名之訊息、日期純量之判定(om2118,2027-01-02;R3、R13、B106;晚於 1.0.115;wsemi 1.9.137):

- 全套(`npm test`,含需 docker 之 `api-` 檔):6,330 passing / 610 pending / 0 failing.
- `order`、欄名之訊息含孤立之代理碼元者改為 `?`,同 `find`;`isScalar` 之日期判定用 `isDate`.新案對改前 `src` 為紅.
- 改前改後對拍(真 PostgreSQL,754 步):不同者只有 `order` 之欄名含孤立代理碼元 1 步.
- 改動行之機械變異 21 項殺 9,存活 12 項為等價.

系列共用檔之搬用、事件所帶之列之遮蔽(pr1924,2026-12-31;R28、R29、R31、R32;晚於 1.0.114;wsemi 1.9.132):

- 全套(`npm test`,含需 docker 之 `api-` 檔):6328 passing/0 failing/610 pending.
- 修前紅(改前 `src` 搭現行 8 個測試檔)154 案;17 處改動逐處改回皆有案轉紅,另 2 項為走不到之防禦碼與證明其走不到之哨兵.
- 改前改後對拍(真 PostgreSQL,4,760 次隨機操作):回傳值、事件、資料庫內容 0 處不同;`g-basic.mjs` 之輸出相同.
- 變異檢查(改動行全數 171 項)殺 158;其餘 13 項為補案 7(重跑皆被殺)、等價 6.四個共用檔與系列他套件逐位元組相同,未另跑.
- 十萬列之入口處理較改前快(一般值約 23%,含日期與位元組者約 6%).

事件發送、資料複製、輸入形狀與 JSON 欄(kc1775,2026-12-29;R4、R5、R9、R30～R35;wsemi 1.9.129):

- 全套(全部 34 檔逐檔執行,含需 docker 之 `api-` 檔):6098 passing/0 failing/610 pending.
- 修前紅(改前 `src` 搭現行 6 個測試檔)208 案;43 處改動逐處改回皆有案轉紅.
- 改前改後對拍(真 PostgreSQL,480 次隨機操作):回傳值、事件、資料庫內容 0 處不同.
- 變異檢查(改動行,抽樣 200 項)殺 189;其餘 11 項為補案 5(重跑皆被殺)、等價 5、走到變異處而懸置 1.
- 打包後之檔重跑 7 個單元檔 752 passing.外部相依多出 Node 內建之 `util`,已列入 `toolg/gDistRollup.mjs` 之 `globals` 與 `external`(2026-12-29),編譯無警告.

決定儲存位置之設定(ob1681、修正輪 ob1681b 與收尾輪 pg3,2026-12-27;R29;wsemi 1.9.128):

- 全套(`npm test`,含需 docker 之 `api-` 檔):5790 passing/0 failing/610 pending.下列各段之全套數字為本次改動之前所得.
- 修前紅(改前 `src` 搭現行測試):`unit-storeopt` 118 案中 80 紅、`unit-dbname` 於修正輪 357 案中 106 紅,其餘為前後皆綠之對照;收尾輪(改前為修正輪之 `src`)454 案中 78 紅、`unit-cvwrite` 1 紅、`unit-diaglog` 2 紅.收尾輪之 20 種改回或改壞皆有案轉紅;`opt.url` 形式之檢核(改前為其前一步之 `src`)478 案中 22 紅,21 種改回或改壞皆有案轉紅.
- 變異檢查(改動行全數):上一輪 84 項殺 63,修正輪 62 項殺 61;存活者逐項比對為等價.
- 新舊對拍(替身驅動,有效設定 300 種、隨機操作 1,500 組;資料庫名稱只用英數與底線):回傳值、事件、連線設定與送出之語句 0 處不同.收尾輪(改前為修正輪之 `src`;`opt.url` 不帶 `/`、路徑、參數,資料庫名稱含特殊字元;有效設定 3,000 種、隨機操作 15,000 組,連線設定取自真驅動之解析結果)亦 0 處不同.

欄名長度、訊息之欄名、事件之複本(2026-12-27 修正輪,rb1671b;R28 之 S73、S75 至 S79):

- 全套 `npm test`(含需 docker 之 `api-` 檔):5151 passing/0 failing/610 pending(`npm test --silent -- --no-parallel`,wsemi 1.9.127).下列各段之全套數字為本次改動之前所得.
- 以尚未發布之 wsemi 1.9.128 跑本次改到之測試檔:`unit-rowinput`、`unit-sqlbuild`、`api-write-safety` 728 passing/0 failing.
- 修前紅(改前 `src` 搭現行測試):`unit-rowinput`、`unit-sqlbuild` 115 案.變異檢查:首輪 186 項殺 163,存活 23 項中 15 項補案後轉為被殺,8 項等價;`cloneRow` 改寫後另跑 17 項全殺.
- 新舊對拍(1.0.110;38 種欄型 × 值直送 1,722 格,套件之寫入 1,140 格):不同者只有位元組值於數值等欄與陣列於 `BYTEA` 欄.
- 主控裁定並補做(2026-12-27,S80):呼叫資料之複製(`cloneInput`)與 `select` 快取改用 `cloneData`,打包後之 dist 亦不與外部共用位元組.全套 `npm test`(經測試鎖):5170 passing (3m) / 0 failing;退回 `cloneDeep` 者新案 7 案轉紅.

數值等欄之位元組值、`BYTEA` 欄之陣列(2026-12-27,rb1671;R28 之 S75、S76):

- 全套 `npm test`(含需 docker 之 `api-` 檔):5081 passing/0 failing/610 pending(`npm test --silent -- --no-parallel`,wsemi 1.9.127).下一段之全套數字為本次改動之前所得.
- 以尚未發布之 wsemi 1.9.128 跑本次改到之測試檔:`unit-rowinput` 284 passing、`api-write-safety` 200 passing,皆 0 failing.
- 修前紅(改前 `src` 搭現行測試):`unit-rowinput` 284 案中 68 紅,`api-write-safety` 之 R28 27 案中 2 紅.變異檢查(改動行全數 111 個):首輪殺 108,存活 3 個補案後皆轉被殺.
- 改前與改後以同一批輸入比對 1,140 格(真 PostgreSQL 17):705 格相同,435 格為本次規格所要求之差異.

位元組值、Blob、JSON 欄收到陣列、錯誤文字取自原值(2026-12-26;R28、R26、R18):

- 全套 `npm test`(含需 docker 之 `api-` 檔):4998 passing/0 failing/610 pending(`npm test --silent -- --no-parallel`,wsemi 1.9.127).下一段之全套數字為本次改動之前所得.
- 以尚未發布之 wsemi 1.9.128 跑本次改到之測試檔:單元四檔 512 passing、`api-write-safety` 191 passing,皆 0 failing.
- 修前紅(改前 `src` 搭現行測試):單元三檔 447 案中 108 紅,`api-write-safety` 之 R28 18 案全紅;逐點改回 24 項全數轉紅(其中「文字取自遮罩後之值」只在 wsemi 1.9.128 有差異,以該版轉紅).
- 改前與改後以同一批輸入比對 2610 組(真 PostgreSQL):2396 組相同,214 組為本次規格所要求之差異,其餘 0 組不同.
- eslint(`src`、`test`)0.

一批之列、`undefined` 欄、`save` 之內容相同(2026-12-26;R26、R27):

- 全套(27 個測試檔逐檔執行,含需 docker 之 `api-` 檔):4853 passing、610 pending、0 failing;以尚未發布之 wsemi 1.9.128 再跑一次,數字相同(pending 與歷來相同).下一段之全套數字為本次改動之前所得.
- 修前紅(改前 `src` 搭現行測試):單元 222 案中 37 紅,`api-write-safety` 173 案中 12 紅;逐點改回 24 項全數轉紅.
- 同值再存(76 組欄型與值 × `autoInsert` 兩值,真 PostgreSQL):`nModified` 為 1 者由 94 組降為 0 組.
- 改前與改後以同一批輸入比對 1620 組:1544 組相同,76 組為上述規格所要求之差異,其餘 0 組不同;儲存內容與呼叫端輸入 0 處不同.
- eslint(`src`、`test`)0.

連線失敗即中斷連線、事件訊息不附加 `AggregateError` 各項(2026-12-25;R24 S64、R25 S61,另補 R25 S62 之 E7 與 R4 之 G4 兩組測試):

- 受影響之單元檔逐檔執行,皆 0 failing:`unit-timeout` 97、`unit-end-after-write` 82、`unit-cache-race` 32、`unit-diagerr` 76、`unit-clienterr` 32、`unit-diaglog` 64、`unit-wellformed` 76、`unit-readable-probe` 128、`unit-returnlist-seq` 56、`unit-readable-align` 144、`unit-createtable-types` 85 passing.
- 指定變異 40 項(連線失敗之中斷 5、訊息 1、整批事件之 `data` 與快取之複製 34)全數轉紅.
- 全套 `npm test`(含需 docker 之 `api-` 檔;2026-12-25 定稿版):4692 passing、610 pending、0 failing(quiet-run `--lock`,exit=0;pending 與歷來相同).下一段之全套數字為本次改動之前所得.

op1534(2026-12-25;逾時、快取世代、失敗與事件之形狀,R4、R23、R24、R25):

- 全套 `npm test`:4621 passing、610 pending、0 failing(quiet-run `--lock`,exit=0;較 r28b 增 129 passing).
- 修前紅(改前 `src` 搭現行測試):單元 1645 案中 121 紅,真資料庫 11 案中 7 紅、4 綠(對照);現行 `src` 全綠.
- eslint(`src`、`test`)0;JSDoc 無 ERROR;README 格式檢查通過.
- 易受負載影響之 `unit-timeout`、`unit-cache-race` 重跑 20 次:全綠.
- 變異:本輪改動行之機械變異分兩組(209 項、136 項,後者含前組補案後須重跑之行),指定變異 33 項;存活與逾時逐項處置完畢:測試缺口皆已補案並確認轉紅,其餘為等價(內外兩層相同之攔截、走不到之縱深檢核與後備訊息、`save` 與 `del` 於每筆之後已清過快取者之末次清除).

r28b(2026-12-17):wsemi 1.9.116 語料 wire 案 24,R28 補入 `unit-diaglog`(detail+reject 3 案 + adapt 1 案);全套 `npm test` 4492 passing / 610 pending / 0 failing(quiet-run `--lock`,exit=0;較連動跟跑之 4487 / 1 failing 增 5);反向驗證(四接縫之 `diag.err` 換為恆等)R28 之 reject 案 2 紅;未改 `src/`.

第 1205 項 pg1205b(2026-12-15):`insert` returnList 方案 B(混合批 `ROLLBACK` 後逐筆單列 `INSERT … ON CONFLICT DO NOTHING` 以 `rowCount` 判定)與寫入類於資料庫已定案後關閉連線失敗不 reject(R20、R23);全套 `npm test` 連跑 3 次皆 4488 passing / 610 pending / 0 failing(quiet-run `--lock`,exit=0;較 pg1205 之 4402 / 615 增 86 passing、減 5 pending〔`api-returnlist-pk` M5 五案由已知限制轉為通過案〕);主鍵矩陣 598 格修後 0 不符;修前紅(前輪 `src` 搭新測試):`unit-returnlist-seq`+`unit-end-after-write` 71 案中 51 紅、`api-returnlist-pk` 48 案中 15 紅;變異最終輪:自訂 51 項殺 50(存活 A08 等價)、外審導出 8 項殺 7(存活 N06 等價)、機械 156 項殺 153(存活 M076、M077 等價,逾時 M063 重跑被殺);eslint 0 error;private-guard CLEAN;外審 agy `gemini-4-neon-high` 9 條(① codex `gpt-6.2-sol` 額度用盡)皆已處置,其中 F01 推翻首版「`del` 之 `done` 恆真為等價」之判定(整批性失敗可達,已補 E2);報告在主控任務 20261215094500 之 `agent-out/pg1205b-修正報告.md`.

第 1205 項 pg1205(2026-12-15):全套 `npm test` 連跑 3 次皆 4402 passing / 615 pending / 0 failing(quiet-run `--lock`,exit=0;較 pg789 之 4244 / 610 / 0 增 158 passing、5 pending〔`api-returnlist-pk` M5 已知限制 5 案〕);主鍵矩陣 598 格(13 種欄型 × 寫法 × 情境),預言機為「逐筆單列 INSERT 取 rowCount 後 ROLLBACK」並比對結果列表、SQLSTATE 與提交後表內容:修前 121 格不符、修後 0;修前紅(HEAD 之 `src` 搭新測試)`unit-returnlist-seq`+`unit-createtable-types` 125 案中 71 案紅(54 案綠為修前即成立之行為,如 `returnList:false` 之語句序列)、`api-returnlist-pk` T1 之 `g`(`-2^63`)欄紅;變異:全範圍機械變異 371 項殺 357、存活 14(補案 8 重跑轉殺、等價 6 附證據),`--custom` 28/28 殺與第二組 9 項(7 殺、2 預期之等價存活),定向 `--at` 重跑 65 項殺 64(1 等價);eslint 0 error(改動 16 檔);private-guard CLEAN;外審 sol(gpt-6.2-sol)11 條:2 條採納修正(`-2^63` 下界、單列過寬)、1 條部分採納(矩陣收緊)、4 條屬方案固有限制已載已知限制並以 M5 追蹤、其餘不採納或範圍外(見報告);報告在主控任務 20261215071000 之 `agent-out/pg1205-修正報告.md`.

第 789 項 pg789(2026-12-01):wsemi 1.9.90 → 1.9.91;全套 `npm test` 4244 passing / 610 pending / 0 failing(quiet-run `--lock`,exit=0;較 oro557e2 之 4218 增 26 案,皆 `unit-cvfind` 新案);首次全套紅 1 案(`api-find-whitelist` S10 之 `order` 陷阱鉤子綁定 `get`,已改為任何讀取皆觸發);修前紅(修前 `src` 搭現行測試)8 案;變異(拿掉 `isPlainObj` 檢核)21 案紅;eslint 0 error(改動檔);L0e 掃描必修 0、待判讀 0;private-guard CLEAN.報告在主控任務 20261201014100 之 `agent-out/pg789-修正報告.md`.

第 557 項對齊輪 oro557e2(2026-11-20):wsemi 1.9.70;全套 `npm test` 4218 passing / 610 pending / 0 failing(quiet-run `--lock`,exit=0;較 oro557e 之 4071 增 147 案:`unit-readable-align` 144、`unit-readable-probe` 2、`api-write-safety` 1);同一探針 329 格,修前(工作樹快照)對修後 83 格不同(A2 19、A3 64),A1、A4、A5、A6 全部不變(已合);修前紅 114 案(快照 `src` 搭現行測試);變異 67 項 65 殺死、2 等價存活(E22、E11b);eslint 0 error(改動檔);L0e 掃描必修 0、待判讀 0.證據與報告在 `<主控>\dnow\20261120043625\agent-out\oro557e2-修正報告.md`.

第 557 項 oro557e(2026-11-20):wsemi 1.9.70;全套 `npm test` 4071 passing / 610 pending / 0 failing(quiet-run `--lock`,exit=0;較前 3833 增 238 案:`unit-pk-given` 與 `unit-readable-probe` 共 234、`api-write-safety` 〈R19〉 4);修前紅(新測試跑於 HEAD 之 `src`):`unit-readable-probe` 58/113 案紅、`api-write-safety` 〈R19〉 2/4 紅、`unit-pk-given` 0/121 紅(規則一原已合規,釘住用);變異 36 個(規則一 9、規則二 27)35 殺死、1 等價存活(E22);eslint 0 error(改動檔);private-guard CLEAN.證據與報告在 `<主控>\dnow\20261120043625\agent-out\oro557e-修正報告.md`.

第 162 項 pg(2026-10-31):自有相依(wsemi 1.9.33、w-package-tools)已為最新;全套 `npm test` 3833 passing / 610 pending / 0 failing(quiet-run `--lock`,exit=0;較前一次 3775 增 58 案:unit-clienterr 32、api-clienterr 22、汙染 4);修前紅(HEAD 版 src)四檔 48 案紅;變異 11/11 殺死;eslint 0 error(改動檔).證據與報告在 `<主控>\dnow\20261031065406\agent-out\pg-修正報告.md`.

第 187 項 a-pg(2026-10-30):wsemi 1.9.32 → 1.9.33;全套 `npm test` 3775 passing / 610 pending / 0 failing(quiet-run `--lock`,exit=0);新增/收緊之 `DatabaseError` 斷言對 1.9.32 紅(unit 1、api 2)、對 1.9.33 綠,變異 `types: []` 5 案紅;eslint 0 error(改動檔).證據與報告在 `<主控>\dnow\20261030184428\agent-out\a-pg-修正報告.md`.

mig-pg(2026-10-29):全套 `npm test` 3773 passing / 610 pending / 0 failing(quiet-run `--lock`,exit=0);`unit-diaglog`+`unit-diagerr` 120 案、`api-diaglog` 41 案全綠;eslint 0 error(改動檔);修前紅:unit 66/120、api 7/41;變異 64/64 殺死(1 個僅盤點掃描殺死,行為等價),api 層(挑 8 個)單獨 5/8.證據在 `<主控>\dnow\20261029002013\agent-out\mig-pg-evidence\`,報告 `…\mig-pg-修正報告.md`.
