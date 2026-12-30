# 累積經驗:主鍵與可讀性

本檔為 `experience.md` 之分冊(2026-12-30 起,只搬移),總說明與索引見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依索引找到所在之檔.

## 實作 run03(2026-10-17;原 T3 + 主鍵只讀自有;fresh session;產物在 `tmp/run03/`)

- 順序照 run02 之經驗:先改帳本(W4–W8、R9、R10、B22–B27),再由規則寫測試,**取紅證據用「修前快照」而非還原程式**:`tmp/run03/pre-suite/{src,test,package.json}`(src 為修前版,test 為新測試),`quiet-run --cwd <該夾> --log <repo>/tmp/run03/red3-write.log -- npx mocha test/api-write-safety.test.mjs`(35 案紅,其餘為行為鎖定修前綠);之後才改程式。node_modules 由 repo 解析。修前版 `cvWrite.mjs` 要在改動前就複製,否則得從對話重建。
- 變異測試腳本 `tmp/run03/mutate3.mjs [M01,M02..]`:在 `tmp/run03/mut/` 副本逐一改字串(`\r\n` 先正規化),只跑 `unit-cvwrite` + `api-write-safety`(約 20–30 秒/個);**等價變異體**:`save` 站點與(當時之)`genInsertList` 的 `ownPk`(資料已先過 `checkData`,改回 `get` 行為不變——M17、M19;`genInsertList` 已於 pg1205 刪除,現為 `listOfInserted` 之 `cleanPk(ownPk(v))`,其值作為比對語句之綁定參數),不必補測試。
- 差分/驗收腳本:`tmp/run03/compat-write3.mjs`(修前 vs 現行,同一組隨機寫入序列;小寫鍵 280 操作表內容完全相同;含 `name: undefined` 變體僅出現已記載之 B24 差異)、`tmp/run03/accept3.mjs`(15 格修前/現行對跑,埠 9062)。臨時 PG:`docker run --rm -d --name run03-worm-pg-9062 … -p 9062:5432 postgres:17-alpine`,用畢 `docker rm -f`。
- 設計判斷:(1)`createTable` 欄名/表名改雙引號引用會使「建表範例含大寫鍵、其後 insert 用小寫鍵」失效——但 HEAD 即「含大寫之鍵建得出欄卻寫不進」(insert/find 一律引用),唯一受影響者是上述混用,已記 B23;(2)表名檢核不另寫文法,用「`quoteTable` 結果須全由雙引號識別字構成」(`reQuoted`)一次擋掉 `"`、`->1; …`、`::型別`、`.*`、空片段;(3)`ON CONFLICT` 更新欄與 INSERT 欄單共用 `colsOf`,才能保證 `EXCLUDED."k"` 必指已插入欄、`undefined` 惡意鍵不進 SQL;(4)`isColumnName` 重用 `cvColumn`(同 find 欄名文法),不另立第二套識別字規則;(5)`ownPk` 用 `propertyIsEnumerable.call`(自有且可列舉一次判定),不用 `hasOwnProperty`(會放行不可列舉屬性)。
- 外審(run03 聚焦審,範圍限 diff+測試,快照在 `tmp/run03/review/`,提示詞 `brief-common.md`):opus 5.5 xhigh 約 14 分、Argon(`gemini-4-argon-high`)約 18 分,皆未被擋、皆自行寫探測腳本實跑;opus 提 5 發現+3 測試缺口全屬實,Argon 提 5 發現+4 測試+1 文件,8 屬實/2 部分屬實。**兩位獨立找到同一個我漏掉的格**:`opt.pk`/欄名為 `Infinity`(find 的 `chkKey` 有 `+k>=0` 排除,但 `chkIdent` 沒有,而我新增的 `isColumnName` 宣稱「同 find 文法」)——凡宣稱「與 X 同文法」就要逐條對照 X 的全部排除條件,不是只重用其子函數。**兩位也都抓到我的 B22「原行為」描述不實**(把 HEAD 下可運作的輸入寫成「語法錯誤」):寫破壞性變更前要對 HEAD 逐項實跑,別憑推論。`iseobj`/`isearr` 以 `for..in` 判空(含繼承可列舉鍵、不含不可列舉鍵)是 wsemi 的既有語意,凡「只讀自有可列舉」的新規則,入口守衛與之不一致處要同時記載。
- 審查者簡報要點:寫明「別跑 npm test/mocha(測試檔用固定容器名並 `docker rm -f`)、別用 docker」、專屬 DB 容器各一(9063/9064)、輸出目錄與快照分開、第一行原文引用以證明讀得到檔;兩位皆遵守,repo 的 `git status` 與未改動檔之 md5 前後一致。
- Windows 工具陷阱:Bash 工具內 `cd /tmp` 會被重置 cwd;`eslint --fix` 會把含 `'` 之 SQL 字串改成 `\'`、把 computed key 改成一般 key——可接受但先備份比對(`tmp/run03/bak/`)。

## 第 557 項:讀取即拋錯之輸入(wsemi `chkReadable`)與主鍵給了而無效(2026-11-20;規則帳本 R19)

- **型別化後端先確認共同規則之適用面**:全族規則一「主鍵給了而非字串即拒絕」之前提是字串 id 型 ORM 之 `autoGenPk` 會把非字串靜默換成新主鍵;本套件無 `autoGenPk`、主鍵欄位型別化(number、boolean、真 Date 為有效值,README、R5、`api-matrix` 皆如此),先實測修前行為(`tmp/` 之入口 × 輸入表)即見「給了而無效者本就全拒、有效型別本就原樣綁定」,故規則一只補釘住測試並於報告載明偏離,不改碼.
- **假驅動即可證「資料庫不變」**:`test/tools/fakePg.mjs` 之 `Fake.calls` 為空陣列 = 未建立 client、未連線、未送語句;入口階段拒絕之測試不需 docker,真資料表之不變另以 `api-write-safety` 〈R19〉一組對照.夾具抽在 `test/tools/readableInputs.mjs`(已撤銷之 Proxy、`Symbol.toStringTag` 拋錯、`ownKeys` 拋錯、`length`／`[0]` 拋錯、有狀態標籤存取器 `lateTag`、計次 `tagCounter`).
- **mocha 報告器遇已撤銷之 Proxy 會崩潰**:斷言失敗時 `actual` 若是已撤銷之 Proxy,報告器 `util.inspect` 拋錯,輸出截斷且離開碼可為 0(變異跑成「存活」之假象,實為崩潰).斷言一律寫 `assert.ok(r.evs[0].d === null, …)`,不寫 `strictEqual(證據中含不可讀值, null)`;變異跑器遇「無 passing 摘要」判殺死並印尾端核對.
- **有狀態之標籤存取器**(第 n 次讀才拋):探針內 `chkReadable` 回可讀後之再次讀取(如 `Object.prototype.toString.call`)仍可能拋;探針整個包 try,拋錯視為不可讀.測試法:先以 `tagCounter` 量一次完整檢核讀取之總次數 R,再對 n = 1..R 各驗「恰一次 error 事件、data 為 null、不連線」,n = R+1 為既有之可讀而無效結果(用固定 n 範圍會因 R 不明而漏掉最後一次讀取).
- **站點盤點測試要同步**:新增共用 `rejectIn` 使 `unit-diaglog` 之 `diag.err`(9→10)與 `Promise.reject`(28→29)計數變動,同步改測試與帳本 R18 站點表(新增第 21 列);站點若落在各操作之 function 切片外(定義於 `createTable` 之前),分項計數不變.
- **布林主鍵於 WHERE 為字面值**:`selectByPk`／`del`／`save` 預讀對布林主鍵產生 `IS TRUE|IS FALSE`(無綁定參數,R6 之 bool 節點),只有 INSERT 為綁定參數;測試「原樣交給驅動」須分辨(`unit-pk-given` 之 `carried`).
- **變異以副本跑**:`tmp/oro557e/work/{src,test}`(置於 repo 內,bare import 由祖先 `node_modules` 解析,不需目錄連結);錨點含縮排,改測試或縮排後須整輪重跑並確認無 `ANCHOR-FAIL`.
- 工具:守門 hook 擋 shell 重導向與 `sed -i`;`git diff --output=<檔>` 可不經重導向存差異;`quiet-run --cwd <副本夾>` 可對 HEAD 之 `git archive` 副本跑新測試取「修前紅」.

### 第 557 項對齊輪(A1~A6,oro557e2;2026-11-20)
- **「修前」是工作樹快照,不是 git HEAD**:第一輪之改動未提交時,以 `cp -r src tmp/<夾>/before/src` 存快照,同一探針對快照與現行碼各跑一次(`probe.mjs <src夾> <輸出tsv>`,329 格),`cmp.mjs` 比兩 tsv;對 HEAD 另跑一次僅供 README「Before」欄之正確性(已發布版之行為).對「修前紅」亦同:`red/{src,test}` 放快照 src 與現行測試,`quiet-run --cwd red`.
- **先以實測校正任務書之預判**:任務書稱「save 之 option 為 ownKeys 拋錯之 Proxy 時 reject 原文」,實測該 Proxy 為**可讀**(lodash `get` 只走 `in`/`get`,不列舉自有鍵;`chkReadable` 預設不給 `ownKeys`),第一輪表 B 該欄之夾具是 `option.autoInsert` 存取器(屬 A2).逐代號實測後才知:A1、A4、A5、A6 修前已合,只有 A2(成員存取器)與 A3(複製階段)不合.
- **A4 單點化**:`mkReadErr`(登錄於 WeakSet)+ `emitError` 內 `isReadErr(err) ? null : data`,各入口不逐點傳 `null`;createTable 之 `inRd` 旗標因此移除.WeakSet 判定不讀錯誤物件之屬性,故對 Proxy 或惡意物件安全.
- **複製處不只一處**:寫入入口於第 1 份複本之後,`checkData`(insert/insertBulk)與 `save` 逐筆檢核各再 `cloneDeep` 一份(供 `chkOrmData` 走訪).第 1 份通過而第 2 份於較深之呼叫堆疊再複製時,過深巢狀(約 4630 層之窄窗,受 JIT 影響非確定)或原型上有狀態之 `constructor` 存取器會讓原文字外洩;一律走 `cloneInput`.確定性測法:`lateCtor(n)`(原型 `constructor` 存取器第 n 次讀取才拋,先量一份 `cloneDeep` 之讀取數 R,取 n = R+1)只擊中第 2 份複本.邊界窗之掃描見 `deepscan` 形腳本,不入測試(非確定).
- **外來值出口收斂**:A2/A3 後 `diag.err` 只剩 4 個驅動接縫,`Promise.reject` 25 處;`unit-diaglog` 之靜態計數與 `unit-diagerr` 之 F5/F6(原斷言外來值遮罩)同步改為「固定詞彙且不含憑證」,斷言更強不是放寬.
- **`cvOrder` 之 symbol 鍵**:`chkReadable({ ownKeys: true })` 只讀字串鍵之描述子;`ownKeys` 多回 symbol 鍵而其 `getOwnPropertyDescriptor` 拋錯者不被探針涵蓋,`readOwn` 原內嵌 `err.message`(修前即有之缺口,sonnet 複審發現);改為 `cvOrder` 之 catch 對「非本模組之錯誤」(讀取呼叫端 order 時拋出者)一律轉 `invalid order: must be a readable value`,`readOwn` 不再包 try 與內嵌訊息(同時涵蓋 `getPrototypeOf` 陷阱只於第 1 次讀取拋錯而判斷與探針已不再拋者,複審 sonnet 之探測腳本於修後重跑確認).
- **字串化樣本訊息**:createTable 之 `obj[${obj}]` 對 Symbol、原型為 null 之物件拋錯,當時改以 `textOfValue`(`String(v)` 失敗退內部標籤)組成,使「可讀而型別不符」之樣本不被新 catch 誤判為不可讀;pg1205 起改為固定詞彙 `invalid createTable: sample is not an effective object`(R22),不再字串化樣本,`textOfValue` 已刪(「可讀而型別不符」與「不可讀」之分界不變,由 `isUnreadableData` 判定).
- **變異跑器排除靜態盤點案**(`--invert --grep "site inventory"`):計數掃描會殺死任何變異而無行為鑑別力;只靠盤點之變異(E23:非 Object 標籤亦列舉鍵)另以 `INCL_INV=1` 單獨確認被盤點殺死.等價存活:E22(`elements: 'first'` 與其後自讀 `length`/`[0]` 之縱深重複)、E11b(`rejectIn` 明傳 `null` 與 `emitError` 單點之縱深重複).
