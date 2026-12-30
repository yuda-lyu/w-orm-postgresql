import pg from 'pg'
import size from 'lodash-es/size.js'
import get from 'lodash-es/get.js'
import map from 'lodash-es/map.js'
import keys from 'lodash-es/keys.js'
import cloneDeep from 'lodash-es/cloneDeep.js'
import isstr from 'wsemi/src/isstr.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import isarr from 'wsemi/src/isarr.mjs'
import isearr from 'wsemi/src/isearr.mjs'
import iseobj from 'wsemi/src/iseobj.mjs'
import isnum from 'wsemi/src/isnum.mjs'
import isnbr from 'wsemi/src/isnbr.mjs'
import isbol from 'wsemi/src/isbol.mjs'
import maskDiagCtrl from 'wsemi/src/maskDiagCtrl.mjs'
import istime from 'wsemi/src/istime.mjs'
import evem from 'wsemi/src/evem.mjs'
import evEmit from 'wsemi/src/evEmit.mjs'
import cloneData from 'wsemi/src/cloneData.mjs'
import getDiag from 'wsemi/src/getDiag.mjs'
import getDiagSecrets from 'wsemi/src/getDiagSecrets.mjs'
import pmSeries from 'wsemi/src/pmSeries.mjs'
import chkOrmStr from 'wsemi/src/chkOrmStr.mjs'
import chkOrmData from 'wsemi/src/chkOrmData.mjs'
import chkReadable from 'wsemi/src/chkReadable.mjs'
import chkValue from 'wsemi/src/chkValue.mjs'
import iseint from 'wsemi/src/iseint.mjs'
import isobj from 'wsemi/src/isobj.mjs'
import pmTimeout from 'wsemi/src/pmTimeout.mjs'
import getErrorMessage from 'wsemi/src/getErrorMessage.mjs'
import { cvFind, cvOrder, cvKey, isDateValue, dateTimeOf } from './cvFind.mjs'
import { genInsert, genConflict, genUpsert, genUpdate, isSameStored, bytesToBuffer, blobColOf, columnTypes, needTypes, unfitOf, jsonArrays, jsonTexts, cvColumns, quoteKey, quoteTable, isColumnName, cvTable } from './cvWrite.mjs'
import lowerFindEq from 'wsemi/src/lowerFindEq.mjs'
import { buildSelect, buildDelete, isSysCol, isLongName, tableNames, LONG_NAME } from './buildSql.mjs'
import copyRows, { chkRows, copyForEvent, isForeignNative } from './copyRows.mjs'
import hasRows, { isRow } from './hasRows.mjs'
import { chkOpt, getLoc } from './chkStoreOpt.mjs'
import genPgConn, { chkUrl } from './genPgConn.mjs'


/**
 * 操作資料庫(PostgreSQL)
 *
 * 本套件之主鍵欄位由opt.pk指定，預設為time，select以外之五函數皆以此欄位認定主鍵。
 * 因主鍵得為承載業務語義之欄位(如時序資料之觀測時間)，insert與save於輸入未帶有效主鍵值時不自動補值，
 * 一律以reject回報(save對主鍵字串含孤立代理字元或NUL者例外，該筆回ok:0與err，見下方字串良構)；del亦不補值，該筆回ok:0與err。
 * 數據之主鍵只讀自有可列舉屬性，僅存在於原型(類別getter、Object.create之原型、被汙染之Object.prototype)者視為缺主鍵。
 * 資料表、欄位與主鍵名放進SQL時一律加雙引號(區分大小寫)，須與資料庫內名稱逐字相同。
 *
 * 字串良構(w-orm系列規則，檢核由wsemi之chkOrmStr、chkOrmData單一擁有，錯誤訊息固定詞彙、不回顯值)：
 * 1. 主鍵值：字串不得含孤立代理字元(UTF-8送出會變為U+FFFD而指到他列)與NUL；insert、insertBulk整批reject(invalid id: <原因> at [data[<k>].<主鍵名>])，save對此類主鍵與資料之違規逐筆回ok:0與err，del逐筆回ok:0與err，selectByPk回傳null。
 * 2. 寫入資料：字串值與鍵名(含巢狀物件、陣列元素)不得含孤立代理字元，insert、insertBulk整批reject(invalid data: <原因> at [data[<k>].<路徑>])，save該筆回ok:0；值之NUL不屬共用檢核(由PostgreSQL自身拒收)，寫入之頂層鍵含NUL或逾63位元組者另於連線之前拒收(invalid data key: <原因> at [data[<k>].<invalid key>])。U+FFFD與成對代理(emoji等)為良構，照常寫入。
 * 3. 建構設定：opt.url、opt.db、opt.cl含孤立代理字元或NUL者建構即throw Error('invalid opt.<名>: <原因>')。
 * 決定儲存位置之設定(R29)：opt.url、opt.db、opt.cl給了而不是有內容之字串者(空字串、數字、包裝物件等)，建構即throw Error('invalid opt.<名>: must be a non-empty string')，opt給了而不是物件者(字串、陣列、Map、函數等)為Error('invalid opt: must be an object')，
 * 不改用預設，否則資料會寫進沒有人指定之資料庫；undefined與null為未給，取預設。opt.db，與opt.cl所含之每一段名稱(schema與資料表各計)，逾63位元組(UTF-8，PostgreSQL名稱之上限)者為Error('invalid opt.<名>: must not be longer than 63 bytes')。皆先於任何連線，不回顯輸入值。
 * 資料庫一律為opt.db所給者，依字面使用。opt.url於主機、埠之後可接?與連線參數(如?application_name=report)，照所給之值交給驅動；主機之後另有路徑者(只有一個/者視同沒有)，建構即throw Error('invalid opt.url: must not contain a database name, use opt.db')；未以postgresql://等開頭者(如h:5432、開頭有空白者)驅動認不出主機，建構即throw Error('invalid opt.url: must start with a scheme such as postgresql://')。
 * 讀取即拋錯之輸入(R19，探針由wsemi之chkReadable單一擁有)：資料容器(insert、insertBulk、save、del之data，createTable之樣本)、option與option.returnList、selectByPk之主鍵、order、createTable之cl與pk引數、建構之opt與其成員，
 * 若讀取即拋錯(已撤銷之Proxy、Symbol.toStringTag拋錯、ownKeys等陷阱拋錯、陣列length或[0]拋錯)，判斷函數雖回false，仍依原失敗通道拒絕而不當成[未給]或[空輸入]：
 * 寫入入口與selectByPk發1次error事件(data引數為null)後reject，不連線、不寫入；建構同步throw；訊息為固定詞彙invalid <名稱>: must be a readable value(不含原例外文字與值)。
 * 可讀而型別不符者照既有處理(如insert(5)回空結果、opt.useCache為5用預設；opt、opt.url、opt.db、opt.cl見上方決定儲存位置之設定)。
 * 容器可讀而成員為拋錯之存取器(opt.<鍵>、option.returnList與option.autoInsert、createTable樣本之成員與陣列[0]，get陷阱只對該鍵拋錯者同)，與資料內巢狀之不可讀值(id、列之成員、陣列其後之元素、欄位值為已撤銷之Proxy或拋錯之存取器，
 * 及原型為null之Date、過深之巢狀、內容已轉移(detached)之位元組值等無法複製者；不分辨原因)，亦為同一固定詞彙(invalid opt.<鍵>|option.<鍵>|sample|data: must be a readable value)與同一通道(error事件恰一次、data為null後reject，資料庫不變)，不轉出存取器或陷阱拋出之文字。
 * 選項容器本身不可讀者名稱為容器名(invalid opt|option)。原型上之存取器不執行(R32)，本套件只讀自有可列舉屬性，原型上之id視為缺主鍵。error事件之data：入口階段(選項與資料之讀取、判定與複製)之拒絕為null，其後之整批拒絕(如invalid id)與逐筆失敗不變。
 * 例外：opt.logDetail與opt.funLog由wsemi之getDiag處置(診斷出口永不失敗)；find之不可讀由wsemi之cvOrmFind以其固定詞彙處置。
 * 主鍵恆不補值(本套件無autoGenPk)：未帶或給了而無效者(包裝物件、物件、陣列、Symbol、BigInt、NaN、無效Date等)一律拒絕，number、boolean、真Date為型別化主鍵欄位之有效值並原樣交給驅動(布林於WHERE為IS TRUE/IS FALSE字面值，其餘為綁定參數)。
 * 診斷輸出與遮罩(w-orm系列規則，由wsemi之getDiag單一擁有，本套件只宣告秘密來源與呼叫點，規格見R-DIAG-01)：本套件會寫console之情形有三：change與error事件之訂閱函數拋錯，或其回傳之原生Promise被拒絕(各輸出一次，不影響操作之結果與時機，其餘訂閱函數照常被呼叫；不成為未處理之拒絕)；操作所用之連線於建立後被後端或網路非同步中斷(label為'client error')；關閉連線失敗(label為'client end failed'，八個函數皆同；操作之結果於關閉之前已確定，成功者照常resolve、失敗者仍以原錯誤reject)。
 * 'client error'者原為未捕捉例外(驅動於連線無進行中語句時發出之'error'事件無人監聽)，使行程終止並把後端錯誤原文印到stderr；現各連線建立即掛監聽，吸收該事件並輸出安全摘要(不含錯誤原文)，不再終止行程，該次操作以既有之失敗通道回報(驅動令進行中與其後之語句reject：整批reject、save預讀reject、del逐筆回ok:0與err)，不新增事件或回傳形狀。
 * 預設只輸出固定標籤與不含個資之摘要(如console.log('change handler threw', { mode: 'insert', errType: 'Error' })、console.log('client error', { mode: 'select', errType: 'DatabaseError', errCode: '57P01' }))，不含資料值、id、使用者識別、後端錯誤原文與連線憑證；
 * opt.logDetail為true時輸出訂閱函數拋出或拒絕之值、或連線中斷之錯誤經遮罩後的副本(console.log(label, 細節))，opt.funLog為函數時改交由它收(label, safe, detail)而不寫console；副本之形態(Error、Map/Set、二進位、函數、存取器等之表示)見wsemi之getDiag。
 * 連線字串與帳密於任何診斷輸出(預設、logDetail、funLog之detail)一律以***遮罩。
 * 對外之錯誤值不含連線憑證：驅動與後端之reject值、error事件之訊息引數、save與del逐筆結果之err，含連線憑證(整串網址、密碼、帳號:密碼、畸形網址之片段等)者為遮罩後之副本(同類別之錯誤，message等字串中之憑證為***，code等非秘密欄位保留)，無憑證者為原物件；本套件自身以固定詞彙組成之錯誤(invalid ...)原樣；單獨之帳號與資料值不遮。
 * 各操作之resolve內容、事件payload(data引數)與時機不受影響(data為呼叫端輸入，屬回傳契約)。
 * change事件於操作整批成功後發出(含0筆異動；實際筆數看res)，error事件於操作失敗或逐筆失敗時發出。change事件之res為回傳值之複本，訂閱函數改寫它不影響回傳值與其後之事件。error事件之訊息與逐筆結果之err恆為非空字串，錯誤本身沒有訊息者為'unknown error'(reject之值仍為原錯誤，其code等欄位不變)。
 * 逾時：建立連線、每一句語句、關閉連線皆有上限，資料庫或網路不回應時呼叫仍會落定，不會永久懸置。
 * 1. 建立連線逾opt.connectTimeoutMs者reject Error('connection timeout')，資料未變。連線階段以任何原因失敗(逾時、認證失敗、伺服器不支援所要求之TLS等)者皆中斷該連線，不留下開著之連線。
 * 2. 每句語句之上限opt.queryTimeoutMs由PostgreSQL執行(連線時送出statement_timeout)：逾時者該句被取消，錯誤為PostgreSQL之DatabaseError(code為'57014')，該句確定未生效；語句過慢或等待鎖者屬此。
 * 3. 伺服器或網路不回應而收不到取消者，於上限再加5秒後由客端放棄並中斷連線：Error('query timeout')，COMMIT無回應者為Error('commit timeout')。關閉連線至多等5秒，逾時者只輸出診斷。
 * 本套件自身之逾時錯誤其code皆為'TIMEOUT'。寫入收到'query timeout'或'commit timeout'者結果不明(伺服器可能已執行)，須先查明再重試；insert、insertBulk於COMMIT之前者必未寫入。
 * 逾時後同一連線上其後之語句不再送出也不再各等一次：insert、insertBulk、select、selectByPk、delAll、createTable整批reject；save該筆回ok:0，其後尚有待處理之筆者整批reject；del該筆與其後各筆皆回ok:0。
 * 上限以句計而非以呼叫計，save與del多筆之總時間可為各句之和。
 * 資料之形狀(R31，w-orm系列一致)：是否為陣列只看Array.isArray；insert、insertBulk、save之陣列內有不是物件之元素(null、數字、字串、陣列、函數、Date、Map等)者整批reject且不連線，
 * 訊息為invalid data[<k>]: must be an object(k為索引最小者)，先於主鍵之檢核；del為該筆回ok:0與err。類別實例與帶自訂Symbol.toStringTag之物件，有自有可列舉之欄位者即為一列。陣列只有1筆而該筆為null、undefined、空字串、NaN或空陣列者視為無數據，不在此列。
 * 只存自有可列舉之欄位(R32)：原型上之存取器不執行亦不寫入，檢核通過之值即寫入之值；自有之存取器存入其回傳之值。
 * 資料、條件、排序、主鍵與選項皆於函數返回之前複製或取值完畢(R35)，其後改動傳入之物件不影響該次操作。
 * 檢核作用於複本、先於連線與任何寫入(createTable之表名、主鍵名與樣本物件之鍵亦於連線之前檢核)；事件回呼收到的數據亦為獨立複本，不得影響待處理之筆。
 * save/del各筆皆已於連線之前判定為失敗者無須連線(結果與事件不因資料庫是否可連線而異)，批次中仍有待處理之筆時連線失敗則整批reject。本套件無autoGenPk，檢核不隨任何設定改變。既有資料不遷移(PostgreSQL以UTF-8儲存，過去寫入孤立代理字元者已被改寫為U+FFFD，無從還原，見README之檢出與清除方式)。
 *
 * @class
 * @param {Object} [opt={}] 輸入設定物件，undefined與null為未給，給了而不是物件者建構即throw Error('invalid opt: must be an object')，預設{}
 * @param {String} [opt.url='postgresql://user:password@127.0.0.1:5432'] 輸入連接資料庫字串，undefined與null為未給，給了而不是有內容之字串者建構即throw Error('invalid opt.url: must be a non-empty string')，不得含孤立代理字元或NUL(建構即throw Error('invalid opt.url: ...'))，形式為'postgresql://帳號:密碼@主機:埠'，其後可接?與連線參數(如?application_name=report&sslmode=verify-full)，須含開頭之postgresql://(省略者建構即throw Error('invalid opt.url: must start with a scheme such as postgresql://'))，不得於主機之後另有路徑(建構即throw Error('invalid opt.url: must not contain a database name, use opt.db'))，資料庫名稱由opt.db給，密碼含特殊字元(@ / ? # 等)時須百分比編碼，預設'postgresql://user:password@127.0.0.1:5432'
 * @param {String} [opt.db='worm'] 輸入使用資料庫名稱字串，undefined與null為未給，給了而不是有內容之字串者建構即throw Error('invalid opt.db: must be a non-empty string')，不得含孤立代理字元或NUL(建構即throw Error('invalid opt.db: ...'))，至多63位元組(逾者建構即throw Error('invalid opt.db: must not be longer than 63 bytes'))，一律依字面使用，連線參數寫於opt.url，預設'worm'
 * @param {String} [opt.cl='test'] 輸入使用資料表名稱字串，undefined與null為未給，給了而不是有內容之字串者建構即throw Error('invalid opt.cl: must be a non-empty string')，不得含孤立代理字元或NUL(建構即throw Error('invalid opt.cl: ...')，否則UTF-8送出時會變為U+FFFD而誤中他表)，schema與資料表名各至多63位元組(逾者建構即throw Error('invalid opt.cl: must not be longer than 63 bytes'))，預設'test'
 * @param {String} [opt.pk='time'] 輸入主鍵欄位名字串，須為識別字(字母或底線開頭，其後字母、數字、底線，至多63 bytes)且不得為系統欄名(ctid、tableoid、xmin、xmax、cmin、cmax)，不合者建構拋出Error('invalid opt.pk')，預設'time'
 * @param {Boolean} [opt.useCache=false] 輸入是否使用select快取，適用於單程序操作，預設false。同一實例之寫入完成後即不再回傳寫入前之值，他實例、他程序與直接改動資料庫者不偵測；每個實例至多保留100組不同之條件與排序，超過者移除最早放入者
 * @param {Integer} [opt.connectTimeoutMs=30000] 輸入建立連線(含驗證)之上限毫秒數，須為1至2147483647之整數或其數字字串，其餘(0、null、Infinity等)視為未給而用預設，讀取即拋錯者建構拋出Error('invalid opt.connectTimeoutMs: must be a readable value')，預設30000(30秒)
 * @param {Integer} [opt.queryTimeoutMs=300000] 輸入每一句語句之上限毫秒數，有效值與不可讀者之處置同opt.connectTimeoutMs；以連線參數statement_timeout送給PostgreSQL執行，取代角色與資料庫層之設定；連線字串自帶statement_timeout者，其值只改變伺服器端之上限，客端仍於本選項之值加5秒時放棄，兩者不同時(連線字串所給較長者)寫入可能得到結果不明之'TIMEOUT'，故角色、資料庫、連線字串所設者皆應改用本選項，並自連線字串移除；經PgBouncer連線者須將statement_timeout列入其ignore_startup_parameters，否則連線被拒，列入後該參數被忽略而伺服器端之上限不生效，須另以ALTER ROLE或ALTER DATABASE設定，否則每次逾時皆為結果不明之'TIMEOUT'(取自其文件，未以實機驗證)，預設300000(5分鐘)
 * @param {Boolean} [opt.logDetail=false] 輸入診斷輸出是否含資料值與錯誤細節(連線字串與帳密仍以***遮罩)，須為true才生效，其餘型別忽略並用預設，預設false(只輸出標籤與不含個資之摘要)
 * @param {Function} [opt.funLog=null] 輸入診斷輸出接收函數funLog(label, safe, detail)，須為函數才生效，其餘型別忽略並用預設；給予時診斷輸出只交給它而不寫console，label為固定標籤、safe為不含個資之摘要、detail為完整細節(連線字串與帳密已以***遮罩)，其回傳之原生Promise若reject亦被吞下，預設null
 * @returns {Object} 回傳操作資料庫物件，各事件功能詳見說明
 */
function WOrmPostgresql(opt = {}) {

    //_cache, 快取鍵→結果; maxCache, 至多保留之組數, 逾者移除最早放入者(R4)
    let _cache = new Map()
    let maxCache = 100

    //cacheGen, 快取之世代(R4): 每次clearCache遞增; 讀取函數於送出查詢之前記下當時之世代, 完成時世代已變者不寫入快取(見setCache)
    let cacheGen = 0

    //opt本身給了而不是物件者拒絕(R29), 先於讀取其任何鍵
    chkOpt(opt)

    //getOptVal, 取呼叫端給的opt之成員值(R19之S35、S38, 對齊A1、A2): 讀取拋錯者一律轉固定詞彙而不轉出拋出者之原訊息, 皆為建構時同步throw:
    //opt本身不可讀(已撤銷之Proxy、get陷阱與Symbol.toStringTag拋錯者等, 以chkReadable判定)為invalid opt: must be a readable value;
    //opt可讀而該成員為存取器且拋錯(chkReadable不呼叫存取器)、或get陷阱只對該鍵拋錯者為invalid opt.<名>: must be a readable value
    let getOptVal = (name) => {
        try {
            return get(opt, name)
        }
        catch (err) {
            if (chkReadable(opt) !== '') {
                throw new Error('invalid opt: must be a readable value')
            }
            throw new Error(`invalid opt.${name}: must be a readable value`)
        }
    }

    //chkOptReadable, opt之成員值為呼叫端給的值: 判斷函數(isestr、isbol)回false後以chkReadable分辨「不可讀」與「型別不符」(R19);
    //不可讀者(已撤銷之Proxy、Symbol.toStringTag拋錯者等)走原失敗通道(建構時同步throw), 訊息為固定詞彙、不含原例外文字, 不被忽略而改用預設;
    //可讀而型別不符者(含字串包裝物件)仍忽略並用預設(K3, 本套件慣例); url、db、cl不適用(見getName)
    let chkOptReadable = (name, v) => {
        if (chkReadable(v) !== '') {
            throw new Error(`invalid opt.${name}: must be a readable value`)
        }
    }

    //getName, 取決定儲存位置之設定(url, db, cl), 未給者為def; 給了而不是有內容之字串者拒絕, 不改用預設(R29)
    //含NUL或孤立代理字元者拒絕(字串良構, R17), 二者皆有者報NUL, 故先於getLoc檢核; chk為該設定自己之檢核(回傳null或原因): 孤立代理字元經UTF-8送出會變為U+FFFD而指到他資料庫或他表
    //(建構設定之信任邊界假設[名稱即呼叫端所指]於此不成立), NUL令extended協定之字串被截斷; 三者皆不組成路徑, 不套以點結尾之檢核
    let getName = (name, def, chk) => {
        let v = getOptVal(name)
        let reason = isestr(v) ? chkOrmStr(v) : null
        if (reason !== null) {
            throw new Error(`invalid opt.${name}: ${reason}`)
        }
        return getLoc(name, v, def, chk)
    }

    //chkLen, 名稱逾PostgreSQL之上限者被伺服器截短而指到他資料庫或他表, 不同名稱亦可能落到同一處(R29)
    let chkLen = (names) => (names.some(isLongName) ? 'must not be longer than 63 bytes' : null)

    //url, db, cl
    let url = getName('url', 'postgresql://user:password@127.0.0.1:5432', chkUrl)
    let db = getName('db', 'worm', (v) => chkLen([v]))
    let cl = getName('cl', 'test', (v) => chkLen(tableNames(v)))

    //useCache
    let useCache = getOptVal('useCache')
    if (!isbol(useCache)) {
        chkOptReadable('useCache', useCache)
        useCache = false
    }

    //getOptMs, 取opt之逾時毫秒數(R24): 有效值為1至2147483647之整數(計時器上限; 數字字串可), 其餘(0、負數、小數、Infinity、null等)視為未給而用預設; 不可讀者建構即throw
    let getOptMs = (name, def) => {
        let v = getOptVal(name)
        if (iseint(v, { use: 'timer', min: 1 })) {
            return Number(v)
        }
        chkOptReadable(name, v)
        return def
    }

    //connectTimeoutMs, 建立連線(含驗證)之上限; queryTimeoutMs, 每一句語句之上限, 由伺服器執行(連線參數statement_timeout, 到時取消該句)
    let connectTimeoutMs = getOptMs('connectTimeoutMs', 30000)
    let queryTimeoutMs = getOptMs('queryTimeoutMs', 300000)

    //closeWaitMs, 關閉連線之等待上限; queryWaitMs, 客端等待語句之上限: 比伺服器端上限多closeWaitMs之寬限, 令伺服器之取消(57014, 該句確定未生效)先到,
    //只在伺服器或網路不回應、取消送不回來時才由客端放棄(結果不明); 夾至計時器上限
    let closeWaitMs = 5000
    let queryWaitMs = Math.min(queryTimeoutMs + closeWaitMs, 2147483647)

    //pkName, 主鍵欄位名, select以外之五函數皆以此欄位認定主鍵, 預設為time
    //須為識別字(同find之欄名文法): 其後放進ON CONFLICT、RETURNING之處皆以雙引號引用, 不合者建構即失敗(R9, W6)
    let pkName = getOptVal('pk')
    if (!isestr(pkName)) {
        chkOptReadable('pk', pkName)
        pkName = 'time'
    }
    else if (!isColumnName(pkName)) {
        throw new Error(isSysCol(pkName) ? 'invalid opt.pk: system column names (ctid, tableoid, xmin, xmax, cmin, cmax) are not supported' : 'invalid opt.pk: must be a plain identifier (letters, digits, underscore; not starting with a digit; up to 63 bytes)')
    }

    //idReasonOf, 主鍵值無效之固定原因字串(有效回傳null; 詞彙固定, 不回顯值, R17)
    //因主鍵欄位得由呼叫端指定, 其型別隨欄位而異, 故此處僅要求有給值而不限定型別,
    //型別與欄位不符者由PostgreSQL回報, 各函數再依其規格處置
    //僅接受原始值(字串、數值、布林)與真Date(內部槽判定), 包裝物件(Object(5)等)與其他物件一律無效(非純量值不得進入條件)
    function idReasonOf(pkv) {
        if (isstr(pkv)) {
            //空字串無效; 含NUL或孤立代理字元者無效(後者經UTF-8送出會變為U+FFFD, 令del誤刪主鍵為U+FFFD之列), 判定由wsemi chkOrmStr單一擁有;
            //首尾皆$之字串為一般字面值(主鍵值恆為綁定參數, 不具引用義)
            return pkv === '' ? 'string is empty' : chkOrmStr(pkv)
        }
        if (pkv === undefined) {
            return 'primary key is missing'
        }
        if (isnbr(pkv)) {
            return isnum(pkv) ? null : 'unsupported primary key value'
        }
        if (isbol(pkv)) {
            return null
        }
        //真Date(有效時間值, 含來自他領域如vm、jest者)且不帶自有屬性、不為子類別(裝飾過之Date於各站點會被不同函數以不同方式解讀)
        //先查原型與自有鍵再取時間值: 帶自有valueOf/Symbol.toPrimitive之Date不得令呼叫端函數被執行(wsemi isDate會ToNumber)
        if (isDateValue(pkv) && (Object.getPrototypeOf(pkv) === Date.prototype || isForeignNative(pkv, Date)) && Reflect.ownKeys(pkv).length === 0 && !Number.isNaN(dateTimeOf(pkv))) {
            return null
        }
        return 'unsupported primary key value'
    }

    //checkPk, 判定主鍵值是否有效
    function checkPk(pkv) {
        return idReasonOf(pkv) === null
    }

    //idErrOf, 主鍵無效之錯誤訊息: invalid id: <原因> at [data[<k>].<主鍵名>], k為該筆在批次內之索引(單一物件為0); 主鍵名為建構時已檢核之識別字
    function idErrOf(reason, k) {
        return `invalid id: ${reason} at [data[${k}].${pkName}]`
    }

    //ownPk, 取一筆數據之主鍵值: 只讀自有可列舉屬性, 不讀繼承值(R10, W8):
    //lodash get會讀原型鏈, 資料型原型汙染(如不安全merge了{"__proto__":{"time":"k7"}})下缺主鍵之數據會作用於汙染值所指之列;
    //缺自有主鍵者回undefined, 由checkPk視為無效主鍵(各函數依既有[缺主鍵]語意處置)
    function ownPk(v) {
        if (v === null || v === undefined || !Object.prototype.propertyIsEnumerable.call(v, pkName)) {
            return undefined
        }
        return v[pkName]
    }

    //cleanPk, 組成條件前取主鍵值之乾淨複本(Date以內部槽重建, 令其不帶呼叫端附加之屬性)
    function cleanPk(pkv) {
        let ms = dateTimeOf(pkv)
        return ms === undefined ? pkv : new Date(ms)
    }

    //ownData, 取一筆數據去除主鍵後之自有可列舉屬性(新物件); 不含繼承屬性, 以免Object.prototype被汙染時汙染鍵成為寫入欄;
    //值為undefined之欄視為未給(R26), 不在其內, 故不參與比對亦不更新
    function ownData(v) {
        let rec = {}
        Object.keys(v).forEach((k) => {
            if (k !== pkName && v[k] !== undefined) {
                Object.defineProperty(rec, k, { __proto__: null, value: v[k], enumerable: true, writable: true, configurable: true }) //描述子null原型, 免受Object.prototype.get/set汙染
            }
        })
        return rec
    }

    //reasonsWf, 主鍵之良構性原因(孤立代理字元、NUL): save對此類主鍵逐筆回ok:0(統一規格, D5); 其餘無效主鍵(未給、型別不符)屬T6之整批性錯誤
    let reasonsWf = Object.create(null)
    reasonsWf['string contains lone surrogate'] = true
    reasonsWf['string contains NUL'] = true

    //getUnfitMsg, 值無法存入其欄之錯誤訊息(R28), what為值之名稱, k為該筆在批次內之索引, col為欄名(呼叫端之資料鍵, 其控制字元換為?); 不回顯值
    function getUnfitMsg(what, k, col) {
        return `invalid data: ${what} can not be stored at [data[${k}].${maskDiagCtrl(col)}]`
    }

    //rowErrOf, 一筆數據寫入前之檢核, 合格回傳null, 否則回傳{ msg, perRow }(R17):
    //v為待寫入之複本(copyRows所得, 已為一列), 其繼承之存取器皆已遮蔽, 走訪不執行呼叫端之程式, 檢核所見即其後寫入之值(R32);
    //msg為固定詞彙之錯誤訊息(不回顯值); perRow表該筆之問題是否為良構性問題(save逐筆處置, 否則為整批性錯誤);
    //主鍵值須有效(因主鍵得承載業務語義故不自動補值; 孤立代理字元或NUL者無效)再檢資料, 故同一筆主鍵先於資料;
    //資料之字串值與鍵名(含巢狀物件、陣列元素、Map/Set等)含孤立代理字元者無效(經UTF-8送出會變為U+FFFD, 令不同值寫成同值或鍵名撞鍵),
    //走訪由wsemi chkOrmData單一擁有, 路徑以批次索引k為根; 值之NUL不屬共用檢核;
    //needKeys為true者(save未開啟autoInsert)於主鍵有效之後、資料良構檢核之前先檢核資料鍵須為識別字(checkKeys, 不合者throw整批性錯誤),
    //故良構性問題(逐筆)不遮蔽同一筆之整批性錯誤
    function rowErrOf(v, k, needKeys = false) {
        let reason = idReasonOf(ownPk(v))
        if (reason !== null) {
            return { msg: idErrOf(reason, k), perRow: reasonsWf[reason] === true }
        }
        if (needKeys) {
            checkKeys(v, k)
        }
        let r = chkOrmData(v, { root: `data[${k}]` })
        if (r !== null) {
            return { msg: `invalid data: ${r.reason} at [${r.path}]`, perRow: true }
        }
        //寫入欄名(頂層自有可列舉且值非undefined之鍵)含NUL者: NUL不屬共用檢核(chkOrmData預設不檢), 但令extended協定之Parse截斷, 與cvWrite之colsOf同判準(該處為縱深), 此處先於連線拒收;
        //過長者(isLongName)被伺服器截短而寫入他欄(R28), 其型別亦無從由查得之各欄得知; 訊息不屬共用詞彙(invalid data key), 不回顯鍵名; 孤立代理之鍵已於上一步拒收
        for (let c of Object.keys(v)) {
            if (v[c] === undefined) {
                continue
            }
            let why = chkOrmStr(c) !== null ? 'contains NUL' : isLongName(c) ? LONG_NAME : ''
            if (why !== '') {
                return { msg: `invalid data key: ${why} at [data[${k}].<invalid key>]`, perRow: true }
            }
        }
        //Blob(含File)之內容只能非同步取得, 驅動會存為{}而不報錯(R28)
        let col = blobColOf(v)
        if (col !== undefined) {
            return { msg: getUnfitMsg('a Blob', k, col), perRow: true }
        }
        return null
    }

    //assertRows, 檢核整批之各元素皆為一列, 先於主鍵與資料之檢核(R31); 不合者拋出, 屬整批性錯誤
    function assertRows(data) {
        let msg = chkRows(data)
        if (msg !== null) {
            throw new Error(msg)
        }
    }

    //checkData, insert與insertBulk寫入前整批檢核(於任何連線與寫入之前一次完成, 失敗屬整批性錯誤, 以最小索引之不合格筆為準);
    //回傳待寫入之各筆, 其第一層之ArrayBuffer與SharedArrayBuffer已換為Buffer(R28)
    function checkData(data) {
        assertRows(data)
        return map(data, function(v, k) {
            let e = rowErrOf(v, k)
            if (e !== null) {
                throw new Error(e.msg)
            }
            return bytesToBuffer(v)
        })
    }

    //pkSnapshot, 檢核當下取得之主鍵值快照: Date以內部槽重建為新Date(其後事件回呼等改動原Date物件, 不影響以此值組成之條件), 其餘原始值本身即不可變
    function pkSnapshot(v) {
        return cleanPk(ownPk(v))
    }

    //checkKeys, save未開啟autoInsert時UPDATE路徑以手寫SQL引用欄名, 故要求該筆資料鍵為識別字(不得為$inc、$custom或帶引號/點/空白之鍵);
    //不合者屬整批性錯誤(於任何連線與寫入之前), 僅檢核自有且值非undefined之鍵(undefined值不會被寫入);
    //含孤立代理字元之鍵不在此檢核(其訊息會帶出該鍵), 交由其後之chkOrmData以固定詞彙(<invalid key>)逐筆回報, 與autoInsert:true一致
    function checkKeys(v, k) {
        try {
            cvColumns(keys(ownData(v)).filter((c) => chkOrmStr(c, { nul: false }) === null))
        }
        catch (err) {
            throw new Error(`invalid data[${k}]: ${err.message}`)
        }
    }

    //pgq, 組成pg之查詢設定物件(所有語句皆經此, 含DDL與交易控制語句BEGIN、COMMIT、ROLLBACK):
    //  1. null原型: pg以一般物件讀取name、rowMode、types、binary等設定, 一般物件會繼承被汙染之Object.prototype同名屬性
    //  2. queryMode恆為extended: 無綁定參數時pg預設走simple protocol而可堆疊執行多語句, extended協定由伺服器拒絕多語句,
    //     令即使產出之語句因呼叫端環境異常(如表名等建構設定被置入片段)含多語句, 亦不致堆疊執行
    function pgq(text, values) {
        let c = Object.create(null)
        c.text = text
        c.values = values
        c.queryMode = 'extended'
        return c
    }

    //isErrPkType, 判定錯誤是否為[主鍵值型別與欄位不符]
    //22P02為invalid_text_representation, 22007為invalid_datetime_format
    function isErrPkType(err) {
        let code = get(err, 'code')
        return code === '22P02' || code === '22007'
    }

    //reIsoTime, ISO時刻字串之形狀: YYYY-MM-DDTHH:mm:ss, 可有小數秒, 可尾綴Z(其餘如+08:00、僅日期、無秒者皆非此形狀); 時刻是否實際存在另以wsemi istime逐欄驗證
    let reIsoTime = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.\d+)?Z?$/

    //getValueType, 依樣本值之JS型別推定欄位型別, 回傳固定常數(不含呼叫端字串):
    //  字串: 形如ISO且實際存在之時刻(年0000不為PostgreSQL接受)為TIMESTAMPTZ, 其餘為TEXT(含+08:00、僅日期、不存在之日期時間)
    //  數值: 整數且在int32內為INTEGER, 逾int32而在int64內(開區間, 不含±2^63)為BIGINT, 其餘(逾int64含±2^63、Infinity、NaN、非整數)為DOUBLE PRECISION; 數字字串屬字串而為TEXT
    //  布林: BOOLEAN; null: TEXT; Date(內部槽判定, 含子類別、帶自有屬性、null原型、跨realm者, 不呼叫其任何方法): TIMESTAMPTZ, 無效Date回傳null由呼叫端拒絕; 其餘(物件、陣列、undefined等): JSONB
    //  BIGINT經驅動讀回為字串(JS number無法安全表示64位元整數), 見README
    function getValueType(value) {
        if (isstr(value)) {
            let m = reIsoTime.exec(value)
            return m !== null && !m[1].startsWith('0000-') && istime(m[1]) ? 'TIMESTAMPTZ' : 'TEXT'
        }
        else if (isnbr(value)) {
            if (!Number.isInteger(value)) {
                return 'DOUBLE PRECISION'
            }
            if (iseint(value, { use: 'int32' })) {
                return 'INTEGER'
            }
            //int64範圍取開區間(-2^63, 2^63): ±2^63皆為可精確表示之double, 比較時不產生誤差; 其中-2^63之十進位文字(String(-(2**63))為-9223372036854776000)逾int64下界而不被BIGINT欄收下, 故與2^63同歸DOUBLE PRECISION
            return value > -(2 ** 63) && value < 2 ** 63 ? 'BIGINT' : 'DOUBLE PRECISION'
        }
        else if (isbol(value)) {
            return 'BOOLEAN'
        }
        else if (value === null) {
            return 'TEXT'
        }
        else if (isDateValue(value)) {
            return Number.isNaN(dateTimeOf(value)) ? null : 'TIMESTAMPTZ'
        }
        else {
            return 'JSONB'
        }
    }

    //ours, ownErr, 本套件自身以固定詞彙組成之錯誤(不經diag.err: 對固定字串挖空會讓缺口反推短密碼);
    //genSqlForCreateTable與createTable讀取呼叫端之樣本物件(存取器、Proxy陷阱、toString皆為使用端程式), 其拋出之值為外來值, 以此登記區分
    let ours = new WeakSet()
    let ownErr = (msg) => {
        let e = new Error(msg)
        ours.add(e)
        return e
    }

    //訊息一律為固定詞彙, 不回顯呼叫端給的值(R22; 形狀同invalid createTable: ...): 樣本非有效物件、select之find與selectByPk之主鍵於結果型別不合時
    let MSG_BAD_SAMPLE = 'invalid createTable: sample is not an effective object'
    let MSG_BAD_FIND = 'can not select by find'
    let MSG_BAD_PK = 'can not select by pk'
    let MSG_BAD_MATCH = 'invalid insert: can not match the inserted rows to the input'
    let MSG_TOO_WIDE = 'invalid insert: too many columns'
    let MSG_NO_PK = 'invalid createTable: the primary key must be a key of the sample'

    //readErrs, mkReadErr, isReadErr: 「呼叫端給的值不可讀」之拒絕(R19之S34、S40, 對齊A4): mkReadErr建立固定詞彙錯誤invalid <名稱>: must be a readable value(不含值與原例外文字;
    //name為該輸入之名稱: data、option、option.<鍵>、pk、cl、sample)並登錄為自有錯誤與不可讀拒絕; 此類拒絕(入口階段: 選項與資料之讀取、判定與複製)之error事件其data引數一律為null
    //(不把不可讀之值交給訂閱函數), 由emitError單點判定(isReadErr以WeakSet判定, 不讀錯誤物件之任何屬性), 各入口不須逐點傳null
    let readErrs = new WeakSet()
    let mkReadErr = (name) => {
        let e = ownErr(`invalid ${name}: must be a readable value`)
        readErrs.add(e)
        return e
    }
    let isReadErr = (err) => {
        return err !== null && typeof err === 'object' && readErrs.has(err)
    }

    //genSqlForCreateTable, 表名(cvTable)、欄名鍵與主鍵名(isColumnName)先檢核再以雙引號引用(與INSERT、UPDATE、find之引用一致, 不折為小寫),
    //型別為getValueType之固定常數集合, 不含呼叫端字串; 不合者拋Error(訊息不回顯該值), 此時尚未送出任何語句(R9, W4)
    function genSqlForCreateTable(tableName, pk, obj) {

        //check, iseobj要求至少一個自有可列舉字串鍵(wsemi)而與欄位來源(自有鍵, Object.entries)一致, 不另以Object.keys重複判定; 訊息為固定詞彙, 不回顯樣本之任何文字(R22)
        if (!iseobj(obj)) {
            throw ownErr(MSG_BAD_SAMPLE)
        }

        //table
        let table = null
        try {
            table = cvTable(tableName)
        }
        catch (err) {
            throw ownErr('invalid createTable: invalid table name')
        }

        //pk
        if (!isColumnName(pk)) {
            throw ownErr('invalid createTable: invalid pk name')
        }

        //columns
        let hasPk = false
        let columns = Object.entries(obj).map(([key, value], i) => {
            if (!isColumnName(key)) {
                throw ownErr(`invalid createTable: unsupported column name at [${i}]`)
            }
            let type = getValueType(value)
            if (type === null) {
                //無效Date(Invalid Date): 無可寫入之時刻, 於送出任何語句之前拒絕; 只報位置, 不回顯值
                throw ownErr(`invalid createTable: invalid date value at [${i}]`)
            }
            let c = `  ${quoteKey(key)} ${type}`
            if (key === pk) {
                hasPk = true
                c = `${c} PRIMARY KEY`
            }
            return c
        })

        //零欄防線: 欄位只取自上一步一次讀取之Object.entries, 以其結果為準(樣本之鍵於兩次讀取之間改變者, 不得建出零欄表)
        if (columns.length === 0) {
            throw ownErr(MSG_BAD_SAMPLE)
        }

        //主鍵須為樣本之鍵, 否則建出之表沒有主鍵, insert與save之ON CONFLICT無從使用(R9)
        if (!hasPk) {
            throw ownErr(MSG_NO_PK)
        }

        //c
        let c = `CREATE TABLE ${table} (\n${columns.join(',\n')}\n);`
        // console.log('c', c)

        return c
    }

    //connectionString, setDb
    let { connectionString, setDb } = genPgConn(url, db)
    // console.log('connectionString', connectionString)

    //diag, 診斷輸出與對外錯誤值遮罩之單一出口(R18, 規格R-DIAG-01, 由wsemi之getDiag擁有): src內不得直接呼叫console;
    //預設只輸出固定標籤與不含個資之摘要, opt.logDetail輸出遮罩後之細節, opt.funLog取代console; 連線字串與帳密(opt.url、組成之連線字串及其解析所得之帳號與密碼)於任何診斷輸出皆遮罩;
    //diag.err遮除外來值(驅動與後端之錯誤、使用端存取器與Proxy陷阱拋出之值)之憑證, 對外之reject、error事件之訊息與逐筆err前必經; 本套件自身以固定詞彙組成之錯誤不經;
    //safe只放mode(本套件固定操作別)與diag.brief之errType、errCode(sqlstate與DatabaseError為本套件宣告); 其後各路徑共用建構時之選項快照, 不再讀取使用端的opt
    let diag = getDiag(opt, {
        secrets: getDiagSecrets({ urls: [url, connectionString] }),
        codes: ['sqlstate'],
        types: ['DatabaseError'],
        safeKeys: ['mode'],
    })

    //ee, 採eventemitter3而不採Node內建之events.EventEmitter,
    //因後者於'error'無監聽者時會將錯誤直接拋出, 將使操作行為隨呼叫端是否註冊監聽而異
    let ee = evem()

    //outErr, 接縫取得之外來值轉為對外之值(diag.err遮除憑證), 並記下其訊息文字(outTexts)供getErrMsg使用;
    //文字取自原值再遮罩, 不取自遮罩後之值: 讀取文字時才產生憑證者(toString、toJSON), 遮罩後之值可能已不含該方法而讀不到原文字(依wsemi版本而異), 或仍為原值而文字未經遮罩
    let outTexts = new WeakMap()
    let outErr = (err) => {
        let r = diag.err(err)
        if (r !== null && (typeof r === 'object' || typeof r === 'function')) {
            outTexts.set(r, diag.mask(getErrorMessage(err)))
        }
        return r
    }

    //getErrMsg, 取錯誤訊息字串, 供逐筆結果之err欄位與error事件使用, 恆為非空字串: 有訊息者即其message(與reject之值之message一致, 不附加AggregateError之各項), 取不到訊息者(空訊息、null、undefined等)為固定詞彙unknown error;
    //外來值之文字已於接縫遮罩(outErr), 其餘為本套件自身之固定詞彙, 此處不遮(固定詞彙經遮罩會被挖空)
    let getErrMsg = (err) => {
        return (outTexts.has(err) ? outTexts.get(err) : getErrorMessage(err)) || 'unknown error'
    }

    //emitChange, 操作整批成功後發出(含0筆異動, 實際筆數看res), 事件僅為附加通知不承擔回傳義務
    //經wsemi之evEmit派發(R30): 每個訂閱函數皆會被呼叫, 其同步拋錯與回傳之Promise被拒絕者各輸出診斷一次, 不影響本次操作
    //res給複本: 訂閱函數改寫收到之物件不得改變回傳值與其後之事件; 無訂閱者時不複製
    let emitChange = (mode, data, res) => {
        if (ee.listenerCount('change') > 0) {
            evEmit(ee, 'change', [mode, data, cloneDeep(res)], {
                funError: (errEmit) => diag('change handler threw', { mode, ...diag.brief(errEmit) }, () => errEmit),
            })
        }
    }

    //emitError, 操作發生錯誤時發出, 錯誤訊息一律轉為字串; 派發同emitChange(R30)
    //正常結果(如查無數據、主鍵未命中、內容相同而未寫入)不得發出, 以免監聽者將常態當異常
    //err為各站點交來之值: 外來值(驅動、後端、使用端程式拋出者)已於接縫(pgClient、pgWait)經outErr遮除憑證, 本套件自身之固定詞彙錯誤原樣; 本函數不再遮罩
    //(其同時收自身之固定詞彙錯誤, 一律遮罩會把固定字串挖空而讓缺口反推短密碼); data為呼叫端輸入, 屬回傳契約
    //「呼叫端給的值不可讀」之拒絕(isReadErr: 入口階段之選項與資料之讀取、判定與複製, 及pk、createTable引數與樣本之讀取)其data引數一律為null(不把不可讀之值交給訂閱函數, 對齊A4);
    //其後之整批拒絕(如invalid id)與逐筆失敗之data不變
    let emitError = (mode, data, err) => {
        evEmit(ee, 'error', [mode, isReadErr(err) ? null : data, getErrMsg(err)], {
            funError: (errEmit) => diag('error handler threw', { mode, ...diag.brief(errEmit) }, () => errEmit),
        })
    }

    //rejectIn, 入口階段(option、data之讀取、判定與複製, 及pk之讀取)之整批性錯誤: 依原失敗通道, error事件恰一次後reject, 不連線、不寫入、不重設快取;
    //error事件之data為null(不把不可讀之值交給訂閱函數, A4); err恆為本套件自身之固定詞彙錯誤(mkReadErr, invalid <名稱>: must be a readable value), 不轉出呼叫端物件拋出之文字, 故不經diag.err
    let rejectIn = (mode, err) => {
        emitError(mode, null, err)
        return Promise.reject(err)
    }

    //getOpt, 取呼叫端給的option之成員值(R19之S35、S38, 對齊A1、A2): 讀取拋錯者一律轉固定詞彙之本套件錯誤而不轉出拋出者之原訊息:
    //option本身不可讀(已撤銷之Proxy、get陷阱與Symbol.toStringTag拋錯者等, 以chkReadable判定)為invalid option: must be a readable value;
    //option可讀而該成員為存取器且拋錯(chkReadable不呼叫存取器)、或get陷阱只對該鍵拋錯者為invalid option.<鍵>: must be a readable value; 由呼叫端之失敗通道處置
    let getOpt = (option, key, def) => {
        try {
            return get(option, key, def)
        }
        catch (err) {
            if (chkReadable(option) !== '') {
                throw mkReadErr('option')
            }
            throw mkReadErr(`option.${key}`)
        }
    }

    //getOptBol, 取option之布林成員: 非布林(含未給)依def; 判斷函數(isbol)回false後以chkReadable分辨, 值不可讀者拋固定詞彙之本套件錯誤,
    //不被判為型別不符而改用預設; 可讀而型別不符者依def(行為不變)
    let getOptBol = (option, key, def) => {
        let v = getOpt(option, key, def)
        if (isbol(v)) {
            return v
        }
        if (chkReadable(v) !== '') {
            throw mkReadErr(`option.${key}`)
        }
        return def
    }

    //isUnreadableData, data(insert、insertBulk、save、del之資料容器, createTable之樣本)經判斷函數(hasRows, createTable為iseobj與isearr)判為無效後之可讀性探針(R19), 回傳true為不可讀:
    //已撤銷之Proxy、ownKeys等陷阱拋錯者、Symbol.toStringTag拋錯者、陣列之長度或[0]讀取拋錯者; 探針只置於判斷為無效之後(有效輸入不多讀);
    //chkReadable不呼叫存取器, hasRows所讀者(陣列長度為1時為[0]及其標籤、自有鍵)而拋錯者於此再讀一次
    //探針自身之任何拋錯(如Symbol.toStringTag之存取器隨讀取次數才拋錯, chkReadable已回可讀後之再次讀取)亦視為不可讀
    let isUnreadableData = (data) => {
        try {

            //標籤、陣列之長度與[0](isearr之讀取)
            if (chkReadable(data, { elements: 'first' }) !== '') {
                return true
            }

            //自有鍵與原型鏈(iseobj之for...in讀取)只於標籤為[object Object]時讀取: 型別陣列、Buffer等非物件者iseobj不列舉其鍵, 此處亦不可列舉其全部索引(誤傳大型二進位資料時之無謂耗用)
            if (Object.prototype.toString.call(data) === '[object Object]' && chkReadable(data, { ownKeys: true }) !== '') {
                return true
            }

            isRow(Array.isArray(data) && data.length === 1 ? data[0] : data)
            return false
        }
        catch (err) {
            return true
        }
    }

    //cloneInput, 複製呼叫端給的資料(與外部使用數據脫勾; R19之S35、S39, 對齊A3), 一律回傳陣列(單一物件為長度1者): 讀取資料內之成員(id、列之成員、陣列之元素、各欄位值)而拋錯者
    //(已撤銷之Proxy、拋錯之存取器與陷阱等巢狀不可讀值, 及原型為null之Date、過深之巢狀、內容已轉移之位元組值等無法複製者)一律轉固定詞彙invalid data: must be a readable value而不轉出拋出者之原訊息,
    //與頂層data不可讀同一通道(由站點之try交rejectIn: error事件恰一次、data引數為null後reject, 不連線、不寫入); 複製處不分辨頂層與巢狀、不分辨拋出之原因;
    //複本所繼承之存取器皆已遮蔽, 其後讀取複本不執行呼叫端之程式(R32)
    let cloneInput = (data) => {
        try {
            return copyRows(data) //含位元組值之內容: 呼叫端於呼叫後改動原值, 不影響存入者(R28 S80)
        }
        catch (err) {
            throw mkReadErr('data')
        }
    }

    //PgClient
    let PgClient = pg.Client
    // console.log('PgClient', PgClient)

    //pgClient, pgConnect, pgRun, pgEnd: 驅動(pg)呼叫之單一接縫(R18): src內不得在此以外呼叫new PgClient、client.connect、client.query、client.end(unit-diaglog掃描);
    //後三者皆經pgWait等待(R24), 令伺服器或網路不回應時仍於期限內落定;
    //驅動與後端拋出或reject之值(含建構時解析連線字串之同步拋錯)為外來值, 一律於此(pgClient與pgWait)經outErr(內為diag.err)遮除憑證後再拋出(無憑證者為原物件, 身分不變; 有則為同類別之副本, code等非秘密欄位保留);
    //各站點之catch、save與del之逐筆err、error事件之訊息皆由此取得已遮罩之值, 故不再逐處包裝; 本套件自身以固定詞彙組成之錯誤不經此(R-DIAG-01 D3)
    //pgClient之mode為呼叫之操作別(供診斷摘要); 連線建立後驅動被後端或網路非同步中斷(無進行中語句時)會於client發出'error'事件, 無監聽者即為未捕捉例外而使行程終止並把錯誤原文印到stderr(R18 站點19),
    //故建立即掛監聽(不待連線成功): 吸收該事件並經diag輸出安全摘要(label與{ mode, errType, errCode }, 不含錯誤原文), 該次操作以既有之失敗通道回報(驅動令進行中與其後之語句reject, 不另造通道);
    //事件之err為驅動之外來值, 僅交diag(其brief只取類別名與SQLSTATE, logDetail之細節經遮罩); 已由本套件中斷之連線(pgKill)其後之事件為中斷自身所致, 不輸出
    //statement_timeout為連線參數: 每句之上限由伺服器執行(R24); 連線字串自帶者由pg以連線字串者為準
    function pgClient(mode) {
        let client = null
        try {
            client = setDb(new PgClient({ connectionString, statement_timeout: queryTimeoutMs }))
        }
        catch (err) {
            throw outErr(err)
        }
        client.on('error', (errClient) => {
            if (killed.has(client)) {
                return
            }
            diag('client error', { mode, ...diag.brief(errClient) }, () => errClient)
        })
        return client
    }

    //killed, 已由本套件中斷之連線 -> 使其中斷之錯誤; pgKill, 逾時或連線階段失敗後中斷連線(R24): 直接銷毀socket, 不可只呼叫client.end()(其送出結束訊息後等對方關閉, 對方不回應即永不落定);
    //伺服器端未提交之交易因連線中斷而回滾; 銷毀自身之失敗不影響原錯誤之回報
    let killed = new WeakMap()
    function pgKill(client, err) {
        killed.set(client, err)
        try {
            client.connection.stream.destroy()
        }
        catch (errDestroy) {}
    }

    //pgWait, 驅動呼叫之等待上限(R24): fun為驅動呼叫, 逾ms毫秒未落定者中斷連線並拋出固定詞彙<what> timeout(code為TIMEOUT, 本套件自身之錯誤故不經diag.err); 驅動自身之失敗為外來值, 經outErr;
    //是否為本套件之逾時以pmTimeout之觀察事件判定, 不比對err.code(外來值也可能帶TIMEOUT)
    async function pgWait(client, fun, ms, what) {
        let late = false
        try {
            return await pmTimeout(fun(), ms, {
                onTrace: (e) => {
                    late = late || e.type === 'timeout'
                },
            })
        }
        catch (err) {
            if (!late) {
                throw outErr(err)
            }
            let e = new Error(`${what} timeout`)
            e.code = 'TIMEOUT'
            pgKill(client, e)
            throw e
        }
    }

    //pgConnect, 以任何原因失敗(逾時、認證失敗、認證機制或TLS不支援、伺服器回錯誤等)者皆先中斷連線再拋出原錯誤(R24): 驅動於此階段只回報錯誤而不關閉socket,
    //伺服器不關線者該socket即留著, 佔住伺服器之連線名額並使行程無法自行結束
    async function pgConnect(client) {
        try {
            await pgWait(client, () => client.connect(), connectTimeoutMs, 'connection')
        }
        catch (err) {
            pgKill(client, err)
            throw err
        }
    }

    //pgRun, q為pgq所組之查詢設定(交易控制語句BEGIN、COMMIT、ROLLBACK亦同, R8);
    //連線已中斷者立即拋同一錯誤, 其後之語句(ROLLBACK、save之下一筆、del之其餘各筆)不再各等一次; COMMIT逾時之訊息獨立(是否已提交不明);
    //驅動以非物件resolve者表該句未送出(pg以真假值分辨成敗, 使用端值之toPostgres等拋出undefined、null、空字串時被當成成功), 一律視為失敗
    async function pgRun(client, q) {
        if (killed.has(client)) {
            throw killed.get(client)
        }
        let r = await pgWait(client, () => client.query(q), queryWaitMs, q.text === 'COMMIT' ? 'commit' : 'query')
        if (!isobj(r)) {
            throw new Error('query returned no result')
        }
        return r
    }
    async function pgEnd(client) {
        await pgWait(client, () => client.end(), closeWaitMs, 'close')
    }

    //pgClose, 八個函數於finally關閉連線之單一出口(R23), 永不拋錯: 操作之結果(成功或失敗)於關閉之前已確定, 關閉失敗(含逾時)不得取代之, 否則呼叫端會把已寫入者誤判為未寫入、或看不到真正之失敗原因;
    //關閉失敗一律走既有之診斷出口(diag, 標籤client end failed, 摘要為{ mode, errType, errCode }, 細節經遮罩), 不發error事件; 已由本套件中斷之連線無須再關閉
    //提交之確認訊息遺失(COMMIT已於伺服端生效而客戶端未收到回覆)為無從消除之固有限制, 見README Known limits
    async function pgClose(client, mode) {
        if (killed.has(client)) {
            return
        }
        try {
            await pgEnd(client)
        }
        catch (err) {
            diag('client end failed', { mode, ...diag.brief(err) }, () => err)
        }
    }

    //clearCache
    function clearCache() {
        _cache.clear()
        cacheGen++
    }

    //getCacheKey
    function getCacheKey(find = {}, order = {}) {
        //cvKey區分Date、bigint、Buffer與字串, 不因JSON.stringify而混同(bigint亦不致拋錯)
        return cvKey(find, order)
    }

    //getCache
    function getCache(find = {}, order = {}) {
        if (_cache.size === 0) {
            return null
        }
        let r = _cache.get(getCacheKey(find, order))
        return r === undefined ? null : cloneData(r) //與外部使用數據脫勾
    }

    //setCache, gen為該次查詢送出之前之世代: 其間快取曾被清除(他呼叫完成寫入)者, 查得之值可能早於該寫入, 不得放進快取(R4)
    function setCache(find, order, data, gen) {
        if (gen !== cacheGen) {
            return
        }
        _cache.set(getCacheKey(find, order), cloneData(data)) //與外部使用數據脫勾
        if (_cache.size > maxCache) {
            _cache.delete(_cache.keys().next().value)
        }
    }

    //insertBatches, 分批送出插入語句並以交易包覆, 回傳實際插入筆數(returnPk為true者另回傳逐筆結果list), 供insert與insertBulk共用
    //PostgreSQL之協定以int16記綁定參數個數故上限為65535, 單一語句可送之筆數受欄位數所限,
    //超出者須分批送出; 分批後單語句之原子性已不足以維持[失敗即不留下部份寫入], 故一律以交易包覆,
    //令單批與分批之保證來源一致而不因批數而異
    //兩函數之衝突政策由useConflict區分, 語句各自獨立:
    //  true : 添加ON CONFLICT DO NOTHING, 已存在主鍵者跳過而不中斷整批, 為insert之語義
    //  false: 不添加, 任一筆撞主鍵之唯一約束即整句失敗且不寫入任何一筆, 為insertBulk之全有全無語義
    //returnPk為true者(insert之returnList; 恆與useConflict同為true)之逐筆結果由資料庫逐筆判定, 不於JS端比對主鍵(R20):
    //  1. 各批照常送出(語句與returnPk為false者逐字相同, 不附RETURNING), 以該批之rowCount判定: 等於該批筆數為全部插入, 為0為全部未插入, 兩者不多送任何語句
    //  2. 某批為部分插入、部分略過(0 < rowCount < 該批筆數)者, 單看筆數無從知道是哪幾筆: 立即(不再送其後之批)ROLLBACK整個交易, 開新交易,
    //     依輸入序對每筆輸入各送一個單列INSERT ... ON CONFLICT DO NOTHING, 以各句之rowCount(1為插入、0為略過)為該筆結果, 全部成功才COMMIT;
    //     結果取自實際提交之那個交易, 第一次交易之筆數不參與; 單列語句僅含該列自有之鍵(缺鍵於多列語句為DEFAULT, 於單列語句為不列該欄, 語義相同)
    //  3. 任何失敗(驅動拋錯、rowCount不是可用之筆數)皆發生於COMMIT之前並ROLLBACK後原樣拋出(筆數不可用者為固定訊息MSG_BAD_MATCH, 不回顯輸入); COMMIT成功之後結果已算定, 不再有會拋錯之運算或語句(僅剩連線關閉, 見pgClose)
    //  4. 單列有值鍵數逾65535者於送出該列所在之批之前拒絕(MSG_TOO_WIDE; 其前已送出之批隨交易ROLLBACK); 單列語句之綁定參數不多於該列於批內之有值鍵數, 故重做階段不須再檢
    //returnPk為false者語句、結果與修前相同
    let insertBatches = async (client, data, useConflict, returnPk = false) => {

        //有陣列或位元組值者先查各欄型別, 會存成他值者拒絕, JSON欄之陣列改以JSON送出(R28); 沒有此類值者不多送查詢;
        //於交易之前查詢, 失敗時無須回滾. data只於此函數內更換, 事件之資料仍為原陣列
        if (data.some(needTypes)) {
            let r = await pgRun(client, pgq(`select * from ${quoteTable(cl)} limit 0`, []))
            let types = columnTypes(get(r, 'fields', []))
            data = data.map((v, k) => {
                let u = unfitOf(v, types)
                if (u !== null) {
                    throw new Error(getUnfitMsg(u.what, k, u.col))
                }
                return jsonArrays(v, types)
            })
        }

        //ltdata, 分批: 一句之每一列皆列出該批各列欄名之聯集(缺者為DEFAULT), 故以列數乘聯集之欄名數不逾65535逐列累計, 令語句長度與綁定參數數皆有上限(R34); 單列恆可自成一批
        let ltdata = []
        let names = new Set()
        for (let v of data) {
            let ks = Object.keys(v) //只看自有之鍵: lodash之keys會讀取原型上之constructor
            let dt = ltdata[ltdata.length - 1]
            let nCols = names.size + ks.filter((k) => !names.has(k)).length
            if (dt === undefined || (dt.length + 1) * nCols > 65535) {
                dt = []
                ltdata.push(dt)
                names.clear()
            }
            dt.push(v)
            ks.forEach((k) => names.add(k))
        }

        //transaction
        await pgRun(client, pgq('BEGIN', []))

        try {

            //nIns, flags(returnPk為true者: 依輸入序之逐筆結果, 1為插入、0為略過)
            let nIns = 0
            let flags = []
            let mixed = false

            //each batch
            for (let dt of ltdata) {

                //mr, 手寫參數化INSERT, 所有值皆以綁定參數送出(見cvWrite)
                let mr = genInsert(cl, dt)

                //returnPk之單列綁定參數逾協定上限(65535)者於送出之前拒絕(單列之有值鍵數逾上限, 分批無法再切小; returnPk為false者不變)
                if (returnPk && mr.values.length > 65535) {
                    throw new Error(MSG_TOO_WIDE)
                }

                //sql
                let sql = mr.query
                if (useConflict) {
                    sql = `${sql} ${genConflict(pkName)}`
                }

                //insert
                let r = await pgRun(client, pgq(sql, mr.values))

                //nIns
                nIns += r.rowCount

                //returnPk為false者至此為止, 語句與結果同修前
                if (!returnPk) {
                    continue
                }

                //nBatch, 該批實際插入筆數須為0..該批筆數之整數, 否則無從判定(如驅動回傳之筆數不可用)而於COMMIT之前拒絕
                let nBatch = r.rowCount
                if (!chkValue(nBatch, 'N3', 'rowCount', { int: true, min: 0, max: size(dt) }).ok) {
                    throw new Error(MSG_BAD_MATCH)
                }

                //全部插入, 全部未插入: 由筆數即可判定, 不多送語句
                if (nBatch === size(dt) || nBatch === 0) {
                    dt.forEach(() => {
                        flags.push(nBatch === 0 ? 0 : 1)
                    })
                    continue
                }

                //部分插入, 部分略過: 單看筆數無從知道是哪幾筆, 不再送其後之批, 改逐筆重做
                mixed = true
                break

            }

            //redo, 部分插入者: 整個交易ROLLBACK後開新交易, 依輸入序逐筆送單列INSERT, 以各句之rowCount(1插入、0略過)為該筆結果(資料庫之判定)
            //結果與筆數皆取自此交易, 第一次交易(已回滾)者不參與; 重做亦於COMMIT之前完成, 任一步失敗由catch之ROLLBACK收束
            if (mixed) {
                await pgRun(client, pgq('ROLLBACK', []))
                await pgRun(client, pgq('BEGIN', []))
                nIns = 0
                flags = []
                for (let v of data) {
                    let mr = genInsert(cl, [v])
                    let r = await pgRun(client, pgq(`${mr.query} ${genConflict(pkName)}`, mr.values))
                    let n = r.rowCount
                    if (n !== 0 && n !== 1) {
                        throw new Error(MSG_BAD_MATCH)
                    }
                    nIns += n
                    flags.push(n === 0 ? 0 : 1)
                }
            }

            //list, 逐筆結果(returnPk為false者為null), 於COMMIT之前算定
            let list = null
            if (returnPk) {
                list = flags.map((nInserted) => {
                    return {
                        n: 1,
                        nInserted,
                        ok: 1,
                    }
                })
            }

            //commit
            await pgRun(client, pgq('COMMIT', []))

            return {
                nIns,
                list,
            }
        }
        catch (err) {

            //rollback, 令已送出之批次一併回滾
            await pgRun(client, pgq('ROLLBACK', [])).catch(() => {})

            throw err
        }

    }

    /**
     * 創建資料表
     * 註: pk未給時採建構時之opt.pk。因insert與save倚賴主鍵之唯一約束達成原子性，
     * 若給予與opt.pk不同之欄位，將建出其餘函數無法正確操作之資料表，故一般應留空或給予相同值。
     * 表名、主鍵名與數據物件之鍵於送出任何語句之前先檢核：鍵與pk須為識別字，表名須為一般名稱、schema.table或完整雙引號名稱，各段名稱至多63位元組(UTF-8，不計引號)，
     * 主鍵名須為數據物件之鍵；
     * 不合者以Error('invalid createTable: ...')整批reject(訊息一律為固定詞彙、不回顯值；數據物件本身不是有效物件者為invalid createTable: sample is not an effective object，無效Date為invalid createTable: invalid date value at [<欄位索引>]，主鍵名不在數據物件內者為invalid createTable: the primary key must be a key of the sample)；表名與欄名一律加雙引號，故區分大小寫
     * (如{userName:1}建出欄userName，與insert、save、select所用之引用一致，不折為小寫)。DDL以extended協定送出，不可堆疊第二語句。
     * cl、pk引數或數據物件讀取即拋錯(已撤銷之Proxy等，含數據物件之成員為拋錯之存取器、陣列之[0]為拋錯之存取器)者：發1次error事件(data為null)後reject Error('invalid cl|pk|sample: must be a readable value')(不轉出拋出者之文字)，不連線。
     *
     * 欄位型別依樣本值之JS型別推定：整數在int32內為INTEGER，逾int32而在int64內(開區間，不含±2^63)為BIGINT，逾int64(含±2^63)、±Infinity、NaN與非整數為DOUBLE PRECISION；
     * 真Date(含子類別、帶自有屬性、null原型、跨realm者，不呼叫其任何方法)為TIMESTAMPTZ，無效Date於送出任何語句之前以Error('invalid createTable: invalid date value at [<欄位索引>]')拒絕；
     * 字串形如YYYY-MM-DDTHH:mm:ss(可有小數秒與尾綴Z)且為實際存在之時刻者為TIMESTAMPTZ，其餘字串(含帶+08:00偏移、僅日期、不存在之日期時間如2026-02-30T10:00:00Z)為TEXT；
     * 布林為BOOLEAN，null為TEXT，物件、陣列與其餘為JSONB。數字字串屬字串而為TEXT。
     * BIGINT欄經驅動(pg)讀回為字串(JS數值無法安全表示64位元整數)，如寫入3000000000讀回'3000000000'，呼叫端須自行轉換。
     * 資料庫錯誤以錯誤物件reject(PostgreSQL之DatabaseError，code為SQLSTATE，如資料表已存在為'42P07')，error事件之訊息為其message。
     * 關閉連線失敗者不影響結果：DDL已成功者仍resolve {ok:1}，DDL失敗者仍以原錯誤reject，關閉之失敗走診斷輸出(標籤client end failed)。
     *
     * @memberOf WOrmPostgresql
     * @param {String} cl 輸入資料表名字串
     * @param {String} [pk=opt.pk] 輸入主鍵欄位名字串，須為數據物件之鍵，預設為建構時之opt.pk
     * @param {Array|Object} arr 輸入數據物件陣列或數據物件
     * @returns {Promise} 回傳Promise，resolve回傳成功訊息，reject回傳錯誤物件
     */
    async function createTable(cl, pk, arr) {

        let isErr = false
        let res = null

        //sql, 引數(表名、主鍵名、數據物件之鍵)於連線之前先檢核並組成DDL: 不合者屬整批性錯誤, 不連線、不送出任何語句, reject前發出1次error事件;
        //因呼叫端給的值不可讀(R19; mkReadErr)而拒絕者, 其error事件之data為null(不把不可讀之值交給訂閱函數, 由emitError單點處理)
        let sql = null
        try {

            //cl, 呼叫端給的值: 非字串者由cvTable拒絕(invalid table name), 其中不可讀者另以固定詞彙區辨(R19)
            if (!isestr(cl) && chkReadable(cl) !== '') {
                throw mkReadErr('cl')
            }

            //pk, 未給時採建構時設定之主鍵欄位; 呼叫端給的值: isestr回false後以chkReadable分辨「不可讀」與「型別不符」(R19), 可讀而非字串者視為未給
            if (!isestr(pk)) {
                if (chkReadable(pk) !== '') {
                    throw mkReadErr('pk')
                }
                pk = pkName
            }

            //obj
            let obj = arr
            if (isearr(obj)) {
                obj = obj[0]
            }

            //check, 樣本為呼叫端給的值: iseobj回false後以chkReadable分辨(R19)
            if (!iseobj(obj)) {
                if (isUnreadableData(obj)) {
                    throw mkReadErr('sample')
                }
                throw ownErr(MSG_BAD_SAMPLE)
            }

            //sql
            sql = genSqlForCreateTable(cl, pk, obj)
            // console.log('sql', sql)

        }
        catch (err) {

            //本套件自身之固定詞彙錯誤(ownErr)原樣; 其餘為讀取呼叫端樣本物件時其存取器、Proxy陷阱或toString拋出之值(如陣列之obj[0]、Object.entries讀成員之存取器),
            //一律轉固定詞彙invalid sample: must be a readable value而不轉出拋出者之原訊息(對齊A2、A3), 與樣本不可讀同一通道: error事件恰一次、data為null(A4, emitError)後reject
            let e = ours.has(err) ? err : mkReadErr('sample')
            emitError('createTable', arr, e)
            return Promise.reject(e)
        }

        //client
        let client = null

        //connect, 建構驅動之同步拋錯(如網址無法解析)與連線失敗同一通道
        try {

            //connect
            client = pgClient('createTable')
            await pgConnect(client)

        }
        catch (err) {
            isErr = true
            res = err
            client = null
        }

        //check
        if (isErr) {

            //emit, 整批性錯誤於reject之前發出
            emitError('createTable', arr, res)

            return Promise.reject(res)
        }

        try {

            //create, DDL亦經pgq(extended協定): 不可堆疊執行第二語句(R8、R9)
            await pgRun(client, pgq(sql, []))
                .then(() => {
                    res = {
                        ok: 1,
                    }
                })
                .catch((err) => {
                    isErr = true
                    res = err
                })

        }
        catch (err) {
            isErr = true
            res = err
        }
        finally {
            //關閉連線之失敗不取代結果或原錯誤(R23, pgClose)
            await pgClose(client, 'createTable')
            client = null
        }
        // console.log('res', res)

        //update
        if (useCache) {
            clearCache()
        }

        //check
        if (isErr) {

            //emit, 整批性錯誤於reject之前發出
            emitError('createTable', arr, res)

            return Promise.reject(res)
        }

        return res
    }

    /**
     * 查詢數據
     *
     * find僅支援系列白名單(規則同delAll，兩者共用同一檢核，檢核由wsemi之cvOrmFind擁有，再轉為方言中立IR並以knex建構PostgreSQL語句)，
     * 不支援或無法轉譯者一律整批reject(訊息為invalid find: 原因 at [路徑])，且於連線與送出任何SQL之前reject，不靜默忽略:
     * 1. 未給、undefined或{}回傳全部數據；傳了值卻不是條件物件(null、陣列含[]與[{...}]、字串、數值、布林、函數、Date、RegExp、Map、Set、類別實例等)
     *    一律reject，不視為{}。
     * 2. 欄位等值{欄: 純量}(多欄為AND，null為is null)；欄位運算子$eq $ne $gt $gte $lt $lte(值為純量)、$in $nin(值為純量陣列，$in:[]為恆假)；
     *    文件層$and $or(值為條件物件之非空陣列，元素不可為{})。純量為字串(不含NUL與孤立代理字元)、有限數值、布林、有效Date；
     *    null僅可用於欄位等值、$eq、$ne。欄名為識別字(字母或底線開頭，其後字母、數字、底線，至多63 bytes)，欄是否存在由PostgreSQL回報。
     * 3. 白名單外一律reject，如$not $nor $regex $options $exists $where $expr $like $ilike $null $notNull $equals $custom、子查詢、欄位層$and/$or、
     *    JSON取值鍵(js->>k)與轉型鍵(v::text)、undefined、bigint、Buffer、NaN、RegExp、函數、Symbol鍵、空的$nin/$and/$or、$in/$nin含null等。
     *    單一find上限: 巢狀32層、$and/$or 1000項、$in/$nin 10000項、節點100000個、綁定參數65535個。
     *    欄是否存在由PostgreSQL回報(42703)：欄名一律未限定引用且資料表加固定別名，故拼錯之欄名即使恰為函數名(如concat、to_json)或與資料表同名，
     *    亦回報欄位不存在，不會對整列求值；PG保證不可建立同名欄之系統欄名(ctid、tableoid、xmin、xmax、cmin、cmax)一律reject(invalid find)。
     *    限制: 視圖輸出欄若取名同系統欄名亦被拒；欄名上限63 bytes以UTF-8計，須為UTF8伺服器編碼；支援PostgreSQL 12以上。
     * 4. 語意差異(SQL式，見README): $ne、$nin(含布林$ne)不命中欄位為NULL之數據(三值邏輯)；MongoDB式後端則會命中。
     *    需明確表達時可用可攜寫法: 排除NULL為{$and:[{f:{$ne:null}},{f:{$ne:x}}]}，含NULL為{$or:[{f:null},{f:{$ne:x}}]}。
     * 5. 字串值一律為字面值(綁定參數)，首尾皆$之字串亦然，於所有比較運算子(等值、$eq、$ne、$gt $gte $lt $lte、$in、$nin)皆不具欄引用義，與表名無關。
     * order僅接受{欄名: 'asc'|'desc'}(可接nulls first|last)，欄名與find同文法(僅識別字，不接受JSON取值鍵->、->>與::轉型鍵)。
     * 數據已取得而關閉連線失敗者仍resolve該數據，關閉之失敗走診斷輸出(標籤client end failed)；查詢失敗者以查詢之錯誤reject。
     * 詳見README〈條件(find)白名單〉與sgud/rule/rulebook_find.md〈條件(find)之支援範圍〉。
     *
     * @memberOf WOrmPostgresql
     * @param {Object} [find={}] 輸入查詢條件物件(系列白名單，規則同delAll之第1-3點)，未給、undefined或{}回傳全部數據，非條件物件或白名單外運算子整批reject
     * @param {Object} [order={}] 輸入排序條件物件
     * @returns {Promise} 回傳Promise，resolve回傳數據，reject回傳錯誤物件
     */
    async function select(find = {}, order = {}) {
        let isErr = false
        let res = null

        //check, 條件與排序先於快取與連線檢核並正規化(不支援者reject, 見cvFind), 其後一律只用正規化複本,
        //令select與delAll經同一檢核(同一find命中即刪除), 且快取鍵不因無效值而與其他條件混同
        try {
            find = cvFind(find)
            order = cvOrder(order)
        }
        catch (err) {

            //emit, 整批性錯誤於reject之前發出, 讀取函數無輸入數據故data為null
            emitError('select', null, err)

            return Promise.reject(err)
        }

        //cache
        if (useCache) {
            let cache = getCache(find, order)
            if (isarr(cache)) {
                return cache
            }
        }

        //mr, 建句與驗證先於連線(S11): 失敗屬整批性錯誤, 不建立 pg.Client
        let mr = null
        try {
            mr = buildSelect(cl, find, order)
        }
        catch (err) {
            emitError('select', null, err)
            return Promise.reject(err)
        }

        //client, gen為快取未命中後、建立連線前之世代(R4)
        let client = null
        let gen = cacheGen

        //connect, 建構驅動之同步拋錯(如網址無法解析)與連線失敗同一通道
        try {

            //connect
            client = pgClient('select')
            await pgConnect(client)

        }
        catch (err) {
            isErr = true
            res = err
            client = null
        }

        //check
        if (isErr) {

            //emit, 整批性錯誤於reject之前發出, 讀取函數無輸入數據故data為null
            emitError('select', null, res)

            return Promise.reject(res)
        }

        try {

            //mr
            //mr 已於連線前建立
            // console.log('mr', mr)
            // console.log('mr.query', mr.query)
            // console.log('mr.values', mr.values)

            //select
            let r = await pgRun(client, pgq(mr.query, mr.values))
            // console.log('r', r)

            //res
            res = get(r, 'rows')

            //check
            if (!isarr(res)) {
                throw new Error(MSG_BAD_FIND) //固定詞彙, 不回顯條件(R22)
            }

            //cache
            if (useCache) {
                setCache(find, order, res, gen)
            }

        }
        catch (err) {
            isErr = true
            res = err
        }
        finally {
            //關閉連線之失敗不取代結果或原錯誤(R23, pgClose)
            await pgClose(client, 'select')
            client = null
        }
        // console.log('res', res)

        //check
        if (isErr) {

            //emit, 整批性錯誤於reject之前發出, 讀取函數無輸入數據故data為null
            emitError('select', null, res)

            return Promise.reject(res)
        }

        return res
    }

    /**
     * 由主鍵查詢單筆數據，因直接由資料表主鍵索引取值，不需如select提取數據至前端再處理，故數據量大時效能較佳
     * 註: 本套件之主鍵欄位由建構時之opt.pk指定，預設為time
     *
     * 主鍵未命中或主鍵值無效(含孤立代理字元或NUL之字串)皆回傳null而不reject，命中之判定基準與insert、save、del內對既有數據之認定一致。
     * 主鍵值之型別與欄位不符時PostgreSQL回報22P02或22007，亦屬主鍵值無效而回傳null。
     * 主鍵值讀取即拋錯(已撤銷之Proxy、Symbol.toStringTag拋錯等)者不同於[可讀而無效]：發1次error事件(data為null)後reject Error('invalid pk: must be a readable value')，不連線。
     * 主鍵為Date者須為沒有自有屬性之真Date，其他執行環境(如Node之vm)所建者亦可；子類別與帶自有屬性者為無效。
     * 關閉連線失敗之處置同select。
     *
     * @memberOf WOrmPostgresql
     * @param {String|Number|Date} pk 輸入主鍵值，即數據之主鍵欄位值
     * @returns {Promise} 回傳Promise，resolve回傳數據物件，若無此主鍵則回傳null，reject回傳錯誤物件
     */
    async function selectByPk(pk) {
        let isErr = false
        let res = null

        //check
        if (!checkPk(pk)) {

            //pk為呼叫端給的值: 判為無效後以chkReadable分辨「不可讀」與「可讀而無效」(R19), 不可讀者(已撤銷之Proxy、Symbol.toStringTag拋錯者等)
            //依寫入入口之失敗通道: error事件恰一次後reject(data為null), 不得與無效主鍵同樣回傳null
            if (chkReadable(pk) !== '') {
                return rejectIn('selectByPk', mkReadErr('pk'))
            }

            //未給有效主鍵值視為查無數據, 判定基準與insert、save、del內對主鍵之認定一致
            return null
        }

        //find, 以建構時設定之主鍵欄位查找, 與insert、save、del、genConflict之認定一致
        let find = lowerFindEq(pkName, cleanPk(pk))

        //cache, 與select共用快取, 因快取鍵值由find與order組成, 故此處等同select(find)之結果
        if (useCache) {
            let cache = getCache(find, [])
            if (isarr(cache)) {
                return get(cache, 0, null)
            }
        }

        //client, gen為快取未命中後、建立連線前之世代(R4)
        let client = null
        let gen = cacheGen

        //connect, 建構驅動之同步拋錯(如網址無法解析)與連線失敗同一通道
        try {

            //connect
            client = pgClient('selectByPk')
            await pgConnect(client)

        }
        catch (err) {
            isErr = true
            res = err
            client = null
        }

        //check
        if (isErr) {

            //emit, 整批性錯誤於reject之前發出, 讀取函數無輸入數據故data為null
            emitError('selectByPk', null, res)

            return Promise.reject(res)
        }

        try {

            //mr, 不使用limit以令結果與select(find)完全等價, 方能安全共用快取,
            //time為主鍵時本就僅回傳1筆, 不會因此多拉數據
            let mr = buildSelect(cl, find)
            // console.log('mr', mr)
            // console.log('mr.query', mr.query)
            // console.log('mr.values', mr.values)

            //select
            let r = await pgRun(client, pgq(mr.query, mr.values))
            // console.log('r', r)

            //rows
            let rows = get(r, 'rows')

            //check
            if (!isarr(rows)) {
                throw new Error(MSG_BAD_PK) //固定詞彙, 不回顯主鍵值(R22)
            }

            //cache
            if (useCache) {
                setCache(find, [], rows, gen)
            }

            //v
            let v = get(rows, 0, null)

            //check, 判定基準與save、del內對既有數據之認定一致
            if (iseobj(v)) {
                res = v
            }
            else {
                //不存在主鍵, 回傳null
                res = null
            }

        }
        catch (err) {

            //check, 主鍵值之型別與欄位不符者亦屬主鍵值無效, 依規格回傳null而不reject
            if (isErrPkType(err)) {
                res = null
            }
            else {
                isErr = true
                res = err
            }

        }
        finally {
            //關閉連線之失敗不取代結果或原錯誤(R23, pgClose)
            await pgClose(client, 'selectByPk')
            client = null
        }
        // console.log('res', res)

        //check
        if (isErr) {

            //emit, 整批性錯誤於reject之前發出, 讀取函數無輸入數據故data為null
            //主鍵未命中與主鍵值無效皆為正常結果而不設isErr, 故不會誤發error
            emitError('selectByPk', null, res)

            return Promise.reject(res)
        }

        return res
    }

    /**
     * 插入數據，僅於主鍵不存在時寫入，已存在者跳過且不覆寫
     *
     * 預設回傳單一聚合物件，n為輸入筆數即本次嘗試插入之基準；nInserted為實際插入筆數，
     * 全數已存在而nInserted為0屬正常結果，不視為錯誤。同批含重複主鍵時僅首筆計入nInserted。
     * 因主鍵得承載業務語義，未帶有效主鍵值時不自動補值，一律以reject回報；首尾皆$之字串為一般字面值(主鍵值恆為綁定參數，不具引用義)。
     * 主鍵字串含孤立代理字元或NUL，或資料之字串值與鍵名(含巢狀、陣列元素)含孤立代理字元者，於連線之前整批reject且不寫入任何一筆，
     * 訊息為固定詞彙、不回顯值(invalid id: <原因> at [data[<k>].<主鍵名>]、invalid data: <原因> at [data[<k>].<路徑>])，k為最小索引之不合格筆。
     * INSERT為手寫參數化SQL，所有值皆以綁定參數送出，物件值(JSONB欄，含帶type鍵者如GeoJSON)由pg序列化為JSON，不被當成子查詢。
     * data、option或option.returnList讀取即拋錯(已撤銷之Proxy等，含option.returnList為拋錯之存取器、資料內巢狀之不可讀值)者不被當成空輸入或未給：發1次error事件(data為null)後reject Error('invalid data|option|option.returnList: must be a readable value')(不轉出拋出者之文字)，不連線、不寫入；
     * 可讀而型別不符者照既有(data回空結果、option.returnList非布林視為false)；沒有資料時仍檢核option。
     * [{}]為一列沒有主鍵之資料，整批reject；不在陣列內之單一{}為沒有資料。
     * 陣列內有不是物件之元素者，於主鍵之檢核與連線之前整批reject，訊息為invalid data[<k>]: must be an object。
     * 值為undefined之欄視為未給，該欄為其預設值或NULL；JSON欄之物件內值為undefined之鍵不存入，陣列內之undefined存為null。
     * 列之第一層欄位值為Buffer、型別陣列、DataView、ArrayBuffer、SharedArrayBuffer者以其所指之位元組送出：BYTEA欄存入該內容，文字類、JSON、UUID等欄由資料庫依內容存入或拒絕。
     * 陣列於JSON、JSONB欄以JSON存入，於其他型別之欄以PostgreSQL陣列存入。位元組值位於物件或陣列之內者不轉換，存入JSON.stringify之結果。自帶toPostgres之物件為驅動之自訂出口，照其回傳值送出而不檢核。
     * 下列各項整批reject且不寫入任何一筆，訊息指出最小索引之不合格筆與其欄名而不回顯值：
     * (1)數值、日期、時間、布林欄之位元組值：invalid data: bytes can not be stored at [data[<k>].<欄名>]；
     * (2)BYTEA欄之陣列：invalid data: an array can not be stored at [data[<k>].<欄名>]；
     * (3)Blob(含File)，其內容只能非同步取得：invalid data: a Blob can not be stored at [data[<k>].<欄名>]，不連線；
     * (4)逾63位元組(UTF-8)之欄名，資料庫會截短而指到他欄：invalid data key: column name is too long (> 63 bytes) at [data[<k>].<invalid key>]，不連線。
     * 任一筆之第一層欄位值為位元組或陣列時，於交易之前多送一句查詢以得知各欄型別，故須有該表之SELECT權限，沒有此類值時不多送；寫入期間不要變更欄之型別，否則以變更前之型別判定。
     *
     * option.returnList為true時改回傳與輸入等長且保序之逐筆陣列，令呼叫端得知[是哪幾筆]為新數據，
     * 而非僅知[有幾筆]。各元素之n恆為1、ok恆為1，因insert之任何錯誤皆屬整批性錯誤而reject，
     * 故逐筆元素不出現ok:0與err；同批含重複主鍵者以首次出現者之nInserted為1，其餘為0。
     * 兩種取值下之不變式為陣列長度等於輸入筆數，且nInserted為1者之筆數等於聚合模式之nInserted。
     * 逐筆結果以資料庫之判定為準，不於JS端比對或模擬其型別轉換(寫法不同而指到同一列者，如TIMESTAMPTZ之不同時區寫法、INTEGER之'01'與1、UUID之大小寫，只有首筆為已插入；
     * 主鍵欄之型別修飾致儲存值與輸入不同者，如NUMERIC(p,s)、TIMESTAMPTZ(p)、extra_float_digits=0之DOUBLE PRECISION，以及改寫主鍵之BEFORE觸發器，亦同)：
     * 各批之語句與returnList為false者逐字相同(不附RETURNING)，該批之實際插入筆數等於該批筆數(全部插入)或為0(全部未插入)時由筆數判定，不多送任何語句；
     * 任一批為部分插入、部分略過時，單看筆數無從知道是哪幾筆：立即ROLLBACK整個交易(其後之批不再送出)，開新交易，依輸入序對每筆輸入各送一個單列INSERT ... ON CONFLICT DO NOTHING，
     * 以各句之rowCount(1為插入、0為略過)為該筆結果，全部成功才COMMIT，結果與筆數皆取自實際提交之那個交易。故行為上須知：
     * (1)含混合批之呼叫其語句數為(混合批之前各批數)+1批+輸入筆數，與輸入筆數同階，輸入量大且常見混合者之代價高於一句多列(全部插入或全部未插入者語句數不變)；
     * (2)第一次交易中之BEFORE ROW觸發器、序列(nextval)之耗用已發生而不隨ROLLBACK復原(列級觸發器於ROLLBACK之前已執行過，其對外之副作用須自行冪等)，語句級觸發器之觸發次數隨語句數而變(混合時每筆一次)；
     * (3)重做於獨立之新交易，與第一次交易之間他連線可能已改變資料，故最終結果對應實際提交之交易，不保證等於第一次交易之筆數。
     * 任何失敗(驅動拋錯、驅動回傳之筆數不可用)皆發生於COMMIT之前，ROLLBACK後整批reject(筆數不可用者為Error('invalid insert: can not match the inserted rows to the input')，不回顯輸入)，不留下寫入；
     * COMMIT成功之後逐筆結果已算定，不再有會拋錯之運算或語句；其後連線關閉失敗不reject(見下)。單列有值鍵數逾65535者於送出前拒絕(invalid insert: too many columns)。returnList為false者語句、結果與效能不變。
     * 關閉連線失敗者不影響結果：已提交者仍resolve本次之結果並發change事件，提交前失敗者仍以原錯誤reject；關閉之失敗走診斷輸出(標籤client end failed，摘要只含操作別與錯誤類別與SQLSTATE，細節經遮罩)。
     * COMMIT之確認訊息於傳輸中遺失(伺服端已提交而客戶端未收到)為無從消除之固有限制，其現象為COMMIT那一句reject(連線中斷之錯誤，或Error('commit timeout'))，該批為全部寫入或全部未寫入，兩者無從分辨；
     * 重試不會重複寫入，但已寫入者重試時nInserted為0。只略過主鍵已存在者，其他唯一約束之衝突(23505)整批reject且一筆不寫。
     *
     * @memberOf WOrmPostgresql
     * @param {Object|Array} data 輸入數據物件或陣列
     * @param {Object} [option={}] 輸入設定物件，預設為{}
     * @param {Boolean} [option.returnList=false] 輸入是否改回傳逐筆結果陣列，預設為false
     * @returns {Promise} 回傳Promise，resolve於returnList為false時回傳插入結果物件{n,nInserted,ok}，
     * 為true時回傳逐筆結果陣列[{n,nInserted,ok}]，reject回傳錯誤物件
     */
    async function insert(data, option = {}) {
        let isErr = false
        let res = null

        //returnList, option與option.returnList為呼叫端給的值: option不可讀、option.returnList不可讀者依原失敗通道(error事件恰一次後reject, R19),
        //可讀而非布林者視為未給(false)
        let returnList = false
        try {
            returnList = getOptBol(option, 'returnList', false)
        }
        catch (err) {
            return rejectIn('insert', err)
        }

        //check
        //輸入無效時, returnList為true者回傳空陣列以對齊save與del之規定
        if (!hasRows(data)) {

            //data為呼叫端給的值: 判為無效後以chkReadable分辨「不可讀」與「型別不符」(R19), 不可讀者(已撤銷之Proxy、陷阱拋錯者等)不得靜默回成功形狀,
            //依原失敗通道(error事件恰一次後reject, 不連線、不寫入); 可讀而型別不符者照既有(輸入無效之通道)
            if (isUnreadableData(data)) {
                return rejectIn('insert', mkReadErr('data'))
            }

            if (returnList) {
                return []
            }
            return {
                n: 0,
                nInserted: 0,
                ok: 1,
            }
        }

        //cloneInput, 與外部使用數據脫勾; 呼叫端物件之getter/Proxy拋錯(巢狀不可讀值)屬整批性錯誤, 轉固定詞彙invalid data: must be a readable value,
        //依原失敗通道(error事件恰一次、data為null後reject, 不連線、不寫入)
        try {
            data = cloneInput(data)
        }
        catch (err) {
            return rejectIn('insert', err)
        }

        //check data, 於連線之前對複本檢核(R17): 因主鍵得承載業務語義故不自動補值, 未帶有效主鍵值(含孤立代理字元或NUL之字串)
        //或資料含孤立代理字元者, 及有元素不是一列者(R31), 屬整批性錯誤, 於reject之前發出一次error事件, 不連線亦不寫入任何一筆
        try {
            data = checkData(data)
        }
        catch (err) {
            emitError('insert', data, err)
            return Promise.reject(err)
        }

        //client
        let client = null

        //connect, 建構驅動之同步拋錯(如網址無法解析)與連線失敗同一通道
        try {

            //connect
            client = pgClient('insert')
            await pgConnect(client)

        }
        catch (err) {
            isErr = true
            res = err
            client = null
        }

        //check
        if (isErr) {

            //emit, 整批性錯誤於reject之前發出
            emitError('insert', data, res)

            return Promise.reject(res)
        }

        try {

            //nAll
            let nAll = size(data)

            //insert, 以ON CONFLICT DO NOTHING令已存在主鍵者跳過而不中斷整批插入,
            //由PostgreSQL於單一語句內原子完成[檢查主鍵未存在]與[寫入], 併發時同一主鍵僅有一次成功,
            //同批含重複主鍵時亦僅首筆成功, 故不須逐筆插入即可取得實際插入筆數
            //筆數過多而超出綁定參數上限者由insertBatches分批送出, 主鍵認定與genConflict一致
            //returnList為true時逐筆結果由資料庫逐筆判定(各批以筆數判定, 部分插入者ROLLBACK後逐筆重做, 見insertBatches), 於COMMIT之前算定,
            //COMMIT成功之後此處僅取用已算定之結果, 不再有會拋錯之運算或語句(連線關閉見finally)
            let { nIns, list } = await insertBatches(client, data, true, returnList)

            //res
            if (returnList) {
                res = list
            }
            else {
                res = {
                    n: nAll,
                    nInserted: nIns,
                    ok: 1,
                }
            }

        }
        catch (err) {
            isErr = true
            res = err
        }
        finally {
            //關閉連線之失敗不取代結果或原錯誤(R23, pgClose)
            await pgClose(client, 'insert')
            client = null
        }

        //update
        if (useCache) {
            clearCache()
        }

        //emit
        if (!isErr) {
            emitChange('insert', data, res)
        }

        //check
        if (isErr) {

            //emit, 整批性錯誤於reject之前發出
            emitError('insert', data, res)

            return Promise.reject(res)
        }

        return res
    }

    /**
     * 批次插入數據，全批視為一個單位，全部插入成功或一筆都不寫入
     *
     * 本函數非insert之加速版，兩者衝突政策不同：insert於主鍵已存在時跳過該筆且整批ok為1，
     * 本函數則於任一筆之主鍵已存在時整批reject且不寫入任何一筆，同批含重複主鍵者亦視為衝突。
     * n為輸入筆數，nInserted為實際插入筆數且成功時恆等於n。
     * 不提供逐筆結果，故不出現ok:0與err，需要逐筆處置者改用insert。
     * 因主鍵得承載業務語義，未帶有效主鍵值時不自動補值，一律以reject回報，
     * 且主鍵檢查於任何寫入之前一次完成，故整批reject時同批之有效筆數亦不會被寫入。
     * 主鍵字串含孤立代理字元或NUL，或資料之字串值與鍵名含孤立代理字元者，同樣於連線之前整批reject(訊息格式同insert)。
     * data讀取即拋錯(已撤銷之Proxy等，含資料內巢狀之不可讀值)者不被當成空輸入：發1次error事件(data為null)後reject Error('invalid data: must be a readable value')(不轉出拋出者之文字)，不連線、不寫入。
     * 不是物件之元素、[{}]、值為undefined之欄、位元組、陣列、Blob與過長欄名之處置同insert；有位元組或陣列時同樣於交易之前多送一句查詢而須有該表之SELECT權限。
     * 關閉連線失敗與COMMIT無從確認者之處置同insert；COMMIT無從確認者須先查明該批是否已寫入，已寫入者重試會因主鍵衝突整批reject。
     *
     * @memberOf WOrmPostgresql
     * @param {Object|Array} data 輸入數據物件或陣列
     * @returns {Promise} 回傳Promise，resolve回傳插入結果物件{n,nInserted,ok}，reject回傳錯誤物件
     */
    async function insertBulk(data) {
        let isErr = false
        let res = null

        //check
        if (!hasRows(data)) {

            //data不可讀者依原失敗通道(R19), 可讀而型別不符者照既有(輸入無效之通道)
            if (isUnreadableData(data)) {
                return rejectIn('insertBulk', mkReadErr('data'))
            }

            return {
                n: 0,
                nInserted: 0,
                ok: 1,
            }
        }

        //cloneInput, 與外部使用數據脫勾; 呼叫端物件之getter/Proxy拋錯(巢狀不可讀值)屬整批性錯誤, 轉固定詞彙invalid data: must be a readable value,
        //依原失敗通道(error事件恰一次、data為null後reject, 不連線、不寫入)
        try {
            data = cloneInput(data)
        }
        catch (err) {
            return rejectIn('insertBulk', err)
        }

        //check data, 於連線之前對複本檢核(R17): 因主鍵得承載業務語義故不自動補值, 未帶有效主鍵值(含孤立代理字元或NUL之字串)
        //或資料含孤立代理字元者, 及有元素不是一列者(R31), 屬整批性錯誤, 於reject之前發出一次error事件, 不連線亦不寫入任何一筆
        try {
            data = checkData(data)
        }
        catch (err) {
            emitError('insertBulk', data, err)
            return Promise.reject(err)
        }

        //client
        let client = null

        //connect, 建構驅動之同步拋錯(如網址無法解析)與連線失敗同一通道
        try {

            //connect
            client = pgClient('insertBulk')
            await pgConnect(client)

        }
        catch (err) {
            isErr = true
            res = err
            client = null
        }

        //check
        if (isErr) {

            //emit, 整批性錯誤於reject之前發出
            emitError('insertBulk', data, res)

            return Promise.reject(res)
        }

        try {

            //nAll
            let nAll = size(data)

            //insertBulk, 不添加conflict, 令任一筆撞主鍵之唯一約束即整句失敗且不寫入任何一筆,
            //同批含重複主鍵者亦於此被偵測為衝突; 筆數過多者由insertBatches分批送出並以交易維持全有全無
            //不附RETURNING, 因成功時逐筆恆為已插入而nInserted恆等於n, 取回主鍵值無資訊量
            let { nIns } = await insertBatches(client, data, false)

            //res
            res = {
                n: nAll,
                nInserted: nIns,
                ok: 1,
            }

        }
        catch (err) {
            isErr = true
            res = err
        }
        finally {
            //關閉連線之失敗不取代結果或原錯誤(R23, pgClose)
            await pgClose(client, 'insertBulk')
            client = null
        }

        //update
        if (useCache) {
            clearCache()
        }

        //emit
        if (!isErr) {
            emitChange('insertBulk', data, res)
        }

        //check
        if (isErr) {

            //emit, 整批性錯誤於reject之前發出
            emitError('insertBulk', data, res)

            return Promise.reject(res)
        }

        return res
    }

    /**
     * 儲存數據，以主鍵為準更新既有數據，未給之欄位保留
     *
     * INSERT為手寫參數化SQL，所有值皆以綁定參數送出，物件值(含帶type鍵者如GeoJSON)以JSON.stringify序列化，不被當成子查詢。
     * 未開啟autoInsert時以手寫參數化UPDATE更新，所有值皆以綁定參數送出($..$字串亦為字面值)，
     * 且資料鍵須為識別字(含$inc、$custom、引號、點、空白者於任何寫入之前整批reject)。
     * 回傳陣列恆與輸入等長，輸入單一物件亦回傳長度1之陣列。
     * 各筆之n為主鍵命中筆數，值為0或1，命中(不論內容有無變更)或經插入而產生皆為1；
     * nInserted與nModified恆同時出現，無對應行為時填0。
     * 給定之欄整個取代現值，不往JSON欄或陣列欄之內容合併；值為undefined之欄視為未給，保留現值且不參與比對，新增之列則為其預設值或NULL。
     * 只比對給定之欄，且以存入後之內容(經該欄型別轉換者，如日期字串、NUMERIC(p,s)之捨入、JSON)判定，皆與現值相同者nModified為0。
     * JSON、JSONB欄之物件與陣列於一次save只以JSON.stringify序列化1次(值帶toJSON者只呼叫1次)，與現值之比較及送出皆用該份文字：JSONB欄之鍵順序不同者為相同；JSON欄保留鍵之順序，故順序不同者為有變更而寫入；
     * 空白與數字之寫法(如1.0與1)不視為變更。值自帶toPostgres者照其回傳值送出，不於送出之前比較。
     * JSON、JSONB欄之字串為JSON文字，一律送出由資料庫比對。
     * 內容相同者不更新該列；惟autoInsert為false而須經資料庫轉換才知相同者，nModified為0但UPDATE已執行(UPDATE觸發器會觸發)。
     * 同批內同一主鍵出現多次者依輸入次序套用，以最後一筆為準，較後者未給之欄保留較前者所寫之值。
     * [{}]為一列沒有主鍵之資料，整批reject；不在陣列內之單一{}為沒有資料，回傳空陣列。沒有資料時仍檢核option。
     * 陣列內有不是物件之元素者，於主鍵之檢核與連線之前整批reject，訊息為invalid data[<k>]: must be an object。
     * 因主鍵得承載業務語義，未帶有效主鍵值(未給、型別不符)時不自動補值，一律以reject回報整批。
     * 主鍵字串含孤立代理字元或NUL，或資料之字串值與鍵名(含巢狀、陣列元素)含孤立代理字元、寫入之頂層鍵含NUL者，於連線之前檢出，
     * 該筆回ok:0(n為1、nInserted與nModified為0，沿用save逐筆失敗之既有形狀)與err(invalid id|data: <原因> at [data[<k>]...]，固定詞彙、不回顯值)且不送查詢，
     * 同批其他筆照常，每筆失敗發1次error事件。
     * 列之第一層欄位值為位元組或陣列者，存入之內容與不可存入之判準同insert；各欄型別取自每筆寫入前讀取現值之查詢，不另送語句。該查詢恆送出，故恆須有該表之SELECT權限。
     * 不可存入之值與逾63位元組之欄名只使該筆回ok:0與err(訊息同insert)，不送寫入語句，同批其他筆照常；未開啟autoInsert時，過長之欄名同其他非識別字之鍵，整批reject。
     * 寫入途中發出之事件(逐筆失敗之error、逐筆新增之change)所帶之列為獨立之複本，訂閱函數改動其內容(含Buffer)不影響存入者。
     * data或option讀取即拋錯(已撤銷之Proxy等，含option.autoInsert為拋錯之存取器、資料內巢狀之不可讀值)者不被當成空輸入或未給：發1次error事件(data為null)後reject Error('invalid data|option|option.autoInsert: must be a readable value')(不轉出拋出者之文字)，不連線、不寫入。
     * 關閉連線失敗者不影響結果：整批未失敗者仍resolve逐筆結果並發change事件，整批失敗者仍以原錯誤reject；關閉之失敗走診斷輸出(標籤client end failed)。
     * 各筆自行提交、不包交易：整批reject時其前各筆可能已寫入。err為'query timeout'之筆結果不明(可能已寫入)，其餘ok:0之筆確定未寫入。
     *
     * @memberOf WOrmPostgresql
     * @param {Object|Array} data 輸入數據物件或陣列
     * @param {Object} [option={}] 輸入設定物件，預設為{}
     * @param {boolean} [option.autoInsert=true] 輸入是否於儲存時發現原本無數據，則自動改以插入處理，只有false關閉，其餘值(含null、0、空字串)皆為預設，預設為true
     * @returns {Promise} 回傳Promise，resolve回傳儲存結果陣列[{n,nInserted,nModified,ok}]，reject回傳錯誤物件
     */
    async function save(data, option = {}) {
        let isErr = false
        let res = null

        //bRows, 沒有資料者須待option檢核之後才回傳, 令空批與有資料時對option之檢核相同(R27)
        let bRows = hasRows(data)

        //check, data不可讀者依原失敗通道(R19), 可讀而型別不符者照既有(輸入無效之通道)
        if (!bRows && isUnreadableData(data)) {
            return rejectIn('save', mkReadErr('data'))
        }

        //cloneInput, 與外部使用數據脫勾; 呼叫端物件之getter/Proxy拋錯(巢狀不可讀值)屬整批性錯誤, 轉固定詞彙invalid data: must be a readable value,
        //依原失敗通道(error事件恰一次、data為null後reject, 不連線、不寫入); 沒有資料者不使用data, 不須複製
        if (bRows) {
            try {
                data = cloneInput(data)
            }
            catch (err) {
                return rejectIn('save', err)
            }
        }

        //autoInsert, option為呼叫端給的值: option不可讀者(已撤銷之Proxy等)、option.autoInsert為存取器而拋錯者皆轉固定詞彙(invalid option|option.autoInsert: must be a readable value),
        //依原失敗通道(error事件恰一次、data為null後reject, R19); 只有false關閉插入, 其餘(未給、null與一切非布林值)用預設true; 只與false比對而不讀取值之內容, 故不另探針
        let autoInsert = true
        try {
            autoInsert = getOpt(option, 'autoInsert', true) !== false
        }
        catch (err) {
            return rejectIn('save', err)
        }

        //check
        if (!bRows) {
            return []
        }

        //check data, 於連線之前對複本檢核(R17): 主鍵含孤立代理字元或NUL之字串, 或資料含孤立代理字元者, 該筆回ok:0與err(固定詞彙, 不回顯值)且不送查詢,
        //同批其他筆照常; 未帶有效主鍵(未給、型別不符)屬T6之整批性錯誤, 未開啟autoInsert時有效筆之資料鍵須為識別字, 不合者亦為整批性錯誤,
        //有元素不是一列者亦同(R31, 先於其他檢核); 整批性錯誤以最小索引者為準, 於reject之前發出一次error事件, 不連線亦不寫入任何一筆; pks為檢核當下所讀之主鍵值, 其後逐筆使用同一份
        let rowErrs = null
        let pks = null
        try {
            assertRows(data)
            rowErrs = []
            pks = []
            for (let k = 0; k < data.length; k++) {
                let v = data[k]
                let e = rowErrOf(v, k, !autoInsert)
                if (e !== null && !e.perRow) {
                    throw new Error(e.msg)
                }
                rowErrs.push(e === null ? null : e.msg)
                pks.push(pkSnapshot(v))
                data[k] = bytesToBuffer(v) //第一層之ArrayBuffer與SharedArrayBuffer換為Buffer(R28), 其後之比對與寫入皆用換算後者
            }
        }
        catch (err) {
            emitError('save', data, err)
            return Promise.reject(err)
        }

        //client, 全批皆已於連線之前判定為逐筆失敗者(無任何待處理之筆)無須連線: 逐筆結果與事件不因資料庫是否可連線而異;
        //混合批次(有待處理之筆)時連線失敗仍整批reject, 不回部分結果
        let needConn = rowErrs.some((e) => e === null)
        let client = null

        //connect, 建構驅動之同步拋錯(如網址無法解析)與連線失敗同一通道
        try {

            //connect
            if (needConn) {
                client = pgClient('save')
                await pgConnect(client)
            }

        }
        catch (err) {
            isErr = true
            res = err
            client = null
        }

        //check
        if (isErr) {

            //emit, 整批性錯誤於reject之前發出
            emitError('save', data, res)

            return Promise.reject(res)
        }

        try {

            //pmSeries
            res = await pmSeries(data, async(v, k) => {

                //rest
                let rest = null

                //check data, 該筆於連線之前已檢核不合格者, 不送查詢, 直接視為該筆無法處理(同批其他筆照常)
                if (rowErrs[k] !== null) {

                    //rest
                    rest = {
                        n: 1,
                        nInserted: 0,
                        nModified: 0,
                        ok: 0,
                        err: rowErrs[k],
                    }

                    //emit, 逐筆失敗於該筆結果定案後發出, 每筆一次
                    emitError('save', copyForEvent(v), rest.err)

                    return rest
                }

                //pkv, 只讀自有主鍵(已於連線之前檢核)
                let pkv = pks[k]

                //row, 待寫入之列; cols, 待寫入之欄(不含主鍵與值為undefined者)
                let row = v
                let cols = ownData(v)

                //_v, 現值; isKnown, 待寫入之欄是否皆為資料表既有之欄; isSame, 待寫入之各欄存入後是否皆與現值相同
                let _v = null
                let isKnown = false
                let isSame = false
                if (true) {

                    //mr
                    let mr = buildSelect(cl, lowerFindEq(pkName, cleanPk(pkv)))
                    // console.log('mr', mr)
                    // console.log('mr.query', mr.query)
                    // console.log('mr.values', mr.values)

                    //select
                    let r = await pgRun(client, pgq(mr.query, mr.values))
                    // console.log('r', r)

                    //types, 各欄之型別, 查無該列者亦有
                    let types = columnTypes(get(r, 'fields', []))

                    //check, 會存成他值者為該筆失敗, 不送寫入語句(R28)
                    let u = unfitOf(cols, types)
                    if (u !== null) {

                        //rest
                        rest = {
                            n: 1,
                            nInserted: 0,
                            nModified: 0,
                            ok: 0,
                            err: getUnfitMsg(u.what, k, u.col),
                        }

                        //emit, 逐筆失敗於該筆結果定案後發出, 每筆一次
                        emitError('save', copyForEvent(v), rest.err)

                        return rest
                    }

                    //rows
                    let rows = get(r, 'rows')
                    // console.log('rows', rows)

                    //_v
                    _v = get(rows, 0, null)
                    // console.log('_v', _v)

                    //row, cols, JSON欄之物件與陣列序列化恰一次, 比對與送出皆用同一份文字(R33); 不寫入者(查無該列且未開啟autoInsert)不序列化
                    if (iseobj(_v) || autoInsert) {
                        row = jsonTexts(v, types)
                        cols = ownData(row)
                    }

                    //isSame, [內容相同]之判定基準為[待寫入物件合併進現值後與現值相同], 非[待寫入物件與現值全等], 故只比待寫入之欄;
                    //合併採淺層覆蓋, 與後端整欄取代之寫入行為一致; 資料表沒有之欄視為不同, 送出語句由資料庫回報
                    if (iseobj(_v)) {
                        let ks = keys(cols)
                        isKnown = ks.every((c) => Object.prototype.hasOwnProperty.call(_v, c))
                        isSame = isKnown && ks.every((c) => isSameStored(cols[c], _v[c], types.get(c)))
                    }

                }

                //快速路徑, 先不寫入直接由前述預讀判斷內容是否相同, 內容相同者本就不須寫入,
                //預讀值縱使已被其他寫入者更動而過期亦不影響正確性, 因內容相同時本次save等價於無操作,
                //無操作可視為於預讀當下即已完成, 其後他人之寫入結果與[本次save先執行再輪到他人]相同
                if (iseobj(_v)) {

                    //check, 沒有待寫入之欄者亦為相同
                    if (isSame) {
                        //相同時不更新

                        //rest
                        rest = {
                            n: 1,
                            nInserted: 0,
                            nModified: 0,
                            ok: 1,
                        }
                        // console.log('相同時不更新', rest, v)

                        return rest
                    }

                }
                else {

                    //check
                    if (!autoInsert) {
                        //不存在且未開啟autoInsert則不寫入

                        //rest
                        rest = {
                            n: 0,
                            nInserted: 0,
                            nModified: 0,
                            ok: 1,
                        }
                        // console.log('不存在', rest, v)

                        return rest
                    }

                }

                //check
                if (autoInsert) {
                    //由PostgreSQL於單一語句內原子完成[查找time]與[插入或更新],
                    //併發時不會因他方已先插入同一time而報錯, 亦不會有兩方各自讀到同一舊值再各自寫入

                    //mr, 手寫參數化INSERT ... ON CONFLICT, 所有值皆以綁定參數送出(見cvWrite之genUpsert);
                    //ON CONFLICT子句與INSERT欄單同一來源: 主鍵名與更新欄皆雙引號引用, 值為undefined之鍵不進SET(R9, W5);
                    //存入後之內容與現值相同者由資料庫於同一語句內判定而不更新(R26): 型別轉換後才相同者(日期字串、NUMERIC之小數位數等)無從於預讀時判定
                    let mr = null
                    try {
                        mr = genUpsert(cl, pkName, row)
                    }
                    catch (err) {

                        //該筆資料鍵含NUL或孤立代理字元(W7)時逐筆回報失敗, 與原由資料庫回報錯誤之逐筆結果一致
                        rest = {
                            n: 1,
                            nInserted: 0,
                            nModified: 0,
                            ok: 0,
                            err: getErrMsg(err),
                        }

                        //emit, 逐筆失敗於該筆結果定案後發出, 每筆一次
                        emitError('save', copyForEvent(v), rest.err)

                        return rest
                    }
                    // console.log('mr', mr)
                    // console.log('mr.query', mr.query)
                    // console.log('mr.values', mr.values)

                    //僅有主鍵欄位(或其餘鍵值皆為undefined)時genConflict無可更新欄位而為DO NOTHING, 以免併發插入同一主鍵者報錯

                    //xmax為0表該列由本語句插入, 非0表係由DO UPDATE更新而來,
                    //衝突而未更新者(DO NOTHING, 或存入後之內容與現值相同)不回傳任何列

                    //save
                    await pgRun(client, pgq(mr.query, mr.values))
                        .then((r) => {

                            //rows
                            let rows = get(r, 'rows')

                            //check
                            if (!isearr(rows)) {
                                //衝突且未更新

                                //rest
                                rest = {
                                    n: 1,
                                    nInserted: 0,
                                    nModified: 0,
                                    ok: 1,
                                }

                            }
                            else if (get(rows, '0.inserted') === true) {
                                //原不存在而插入

                                //rest
                                rest = {
                                    n: 1,
                                    nInserted: 1,
                                    nModified: 0,
                                    ok: 1,
                                }
                                // console.log('之前不存在且可自動插入', rest, v)

                            }
                            else {
                                //原已存在而更新

                                //rest
                                rest = {
                                    n: 1,
                                    nInserted: 0,
                                    nModified: 1,
                                    ok: 1,
                                }
                                // console.log('不相同時須更新', rest, v)

                            }

                        })
                        .catch((err) => {

                            //rest
                            rest = {
                                n: 1,
                                nInserted: 0,
                                nModified: 0,
                                ok: 0,
                                err: getErrMsg(err),
                            }

                        })

                }
                else {
                    //未開啟autoInsert則僅能更新既有數據, 不可用INSERT以免無中生有,
                    //由UPDATE...WHERE主鍵原子完成[查找主鍵]與[更新], 併發時不會遺失更新

                    //mr, 手寫參數化UPDATE, 所有值皆以綁定參數送出(見cvWrite之genUpdate);
                    //欄名鍵已於連線之前(checkKeys)檢核為識別字; 必有待寫入之欄: 沒有者已於前述視為內容相同而回傳
                    let mr = genUpdate(cl, pkName, cleanPk(pkv), cols, isKnown)
                    // console.log('mr', mr)
                    // console.log('mr.query', mr.query)
                    // console.log('mr.values', mr.values)

                    //save
                    await pgRun(client, pgq(mr.query, mr.values))
                        .then((r) => {

                            //check
                            if (r.rowCount > 0) {
                                //已更新, 惟存入後之內容與更新前相同者nModified為0(R26)

                                //rest
                                rest = {
                                    n: 1,
                                    nInserted: 0,
                                    nModified: get(r, 'rows', []).some((x) => x.modified === true) ? 1 : 0,
                                    ok: 1,
                                }
                                // console.log('不相同時須更新', rest, v)

                            }
                            else {
                                //預讀後至更新前已被他人刪除, 視為不存在

                                //rest
                                rest = {
                                    n: 0,
                                    nInserted: 0,
                                    nModified: 0,
                                    ok: 1,
                                }

                            }

                        })
                        .catch((err) => {

                            //rest
                            rest = {
                                n: 1,
                                nInserted: 0,
                                nModified: 0,
                                ok: 0,
                                err: getErrMsg(err),
                            }

                        })

                }

                //cache, 該筆之語句已執行(各筆自行提交, 不待整批結束): 於發出該筆之事件(insert、error)之前先清快取, 令事件內之讀取看得到已寫入之各筆(R4)
                if (useCache) {
                    clearCache()
                }

                //emit, 該筆經插入而產生者另發mode為insert之change事件, 供呼叫端區辨新增與更新
                if (rest.nInserted === 1) {
                    emitChange('insert', copyForEvent(v), rest)
                }

                //emit, 逐筆失敗於該筆結果定案後發出, 每筆一次
                if (rest.ok === 0) {
                    emitError('save', copyForEvent(v), rest.err)
                }

                return rest
            })

        }
        catch (err) {
            isErr = true
            res = err
        }
        finally {
            if (client !== null) {
                //關閉連線之失敗不取代結果或原錯誤(R23, pgClose)
                await pgClose(client, 'save')
            }
            client = null
        }

        //update
        if (useCache) {
            clearCache()
        }

        //emit
        if (!isErr) {
            emitChange('save', data, res)
        }

        //check
        if (isErr) {

            //emit, 整批性錯誤於reject之前發出
            emitError('save', data, res)

            return Promise.reject(res)
        }

        return res
    }

    /**
     * 刪除數據
     *
     * 回傳陣列恆與輸入等長，各筆之n與nDeleted皆為主鍵命中筆數，值為0或1，未命中為0且屬正常結果。
     * 判斷某筆是否真的被刪除一律以nDeleted為準。
     * 未帶有效主鍵值(含主鍵字串含孤立代理字元或NUL，以及[{}]與不是物件之元素)者為該筆之輸入問題，回ok:0與err(invalid id: <原因> at [data[<k>].<主鍵名>]，固定詞彙、不回顯值)且不送查詢，不中斷其餘筆數，
     * 以此與[主鍵未命中]之ok:1區辨。
     * data讀取即拋錯(已撤銷之Proxy等，含資料內巢狀之不可讀值)者不被當成空輸入：發1次error事件(data為null)後reject Error('invalid data: must be a readable value')(不轉出拋出者之文字)，不連線、不送任何查詢。
     * 關閉連線失敗者不影響結果：整批未失敗者仍resolve逐筆結果並發change事件，整批失敗者仍以原錯誤reject；關閉之失敗走診斷輸出(標籤client end failed)。
     * 某筆無回應(err為'query timeout')或連線中斷者，該筆結果不明(可能已刪除)，其後各筆未送出而皆回ok:0；刪除可安全重試。
     *
     * @memberOf WOrmPostgresql
     * @param {Object|Array} data 輸入數據物件或陣列
     * @returns {Promise} 回傳Promise，resolve回傳刪除結果陣列[{n,nDeleted,ok}]，reject回傳錯誤物件
     */
    async function del(data) {
        let isErr = false
        let res = null

        //check
        if (!hasRows(data)) {

            //data不可讀者依原失敗通道(R19), 可讀而型別不符者照既有(輸入無效之通道)
            if (isUnreadableData(data)) {
                return rejectIn('del', mkReadErr('data'))
            }

            return []
        }

        //cloneInput, 與外部使用數據脫勾; 呼叫端物件之getter/Proxy拋錯(巢狀不可讀值)屬整批性錯誤, 轉固定詞彙invalid data: must be a readable value,
        //依原失敗通道(error事件恰一次、data為null後reject, 不連線、不送任何查詢)
        try {
            data = cloneInput(data)
        }
        catch (err) {
            return rejectIn('del', err)
        }

        //check pk, 於連線之前對複本檢核(R17): 逐筆處置, 主鍵無效(缺主鍵、含孤立代理字元或NUL之字串等)者該筆回ok:0與err(固定詞彙, 不回顯值)且不送查詢,
        //同批其他筆照常; pks為檢核當下所讀之主鍵值快照(只讀自有可列舉屬性, 繼承值視為缺主鍵, R10; Date已重建為新Date), 其後逐筆使用同一份,
        //故事件回呼改動事件所帶之數據(含其中之Date主鍵)不影響其後各筆刪除之列; 不是一列之元素視為缺主鍵, 且不讀其成員(R31)
        let reasons = map(data, (v) => idReasonOf(isRow(v) ? ownPk(v) : undefined))
        let pks = map(data, (v) => (isRow(v) ? pkSnapshot(v) : undefined))

        //client, 全批皆已於連線之前判定為逐筆失敗者(無任何待處理之筆)無須連線: 逐筆結果與事件不因資料庫是否可連線而異;
        //混合批次(有待處理之筆)時連線失敗仍整批reject, 不回部分結果
        let needConn = reasons.some((r) => r === null)
        let client = null

        //connect, 建構驅動之同步拋錯(如網址無法解析)與連線失敗同一通道
        try {

            //connect
            if (needConn) {
                client = pgClient('del')
                await pgConnect(client)
            }

        }
        catch (err) {
            isErr = true
            res = err
            client = null
        }

        //check
        if (isErr) {

            //emit, 整批性錯誤於reject之前發出
            emitError('del', data, res)

            return Promise.reject(res)
        }

        try {

            // //database, collection
            // let database = client.db(opt.db)
            // let collection = database.collection(opt.cl)

            //pmSeries
            res = await pmSeries(data, async(v, k) => {

                //rest
                let rest = null

                //pkv, 檢核當下所讀之自有主鍵
                let pkv = pks[k]

                //check pk, 未帶有效主鍵者不補值亦不送查詢, 直接視為該筆無法處理
                if (reasons[k] !== null) {

                    //rest
                    rest = {
                        n: 0,
                        nDeleted: 0,
                        ok: 0,
                        err: idErrOf(reasons[k], k),
                    }

                    //emit, 逐筆失敗於該筆結果定案後發出, 每筆一次; 給複本, 訂閱函數改寫之不影響其後之change事件
                    emitError('del', copyForEvent(v), rest.err)

                    return rest
                }

                //mr
                let mr = buildDelete(cl, lowerFindEq(pkName, cleanPk(pkv)))
                // console.log('mr', mr)
                // console.log('mr.query', mr.query)
                // console.log('mr.values', mr.values)

                //del, n與nDeleted皆為主鍵命中筆數, 未命中為0
                await pgRun(client, pgq(mr.query, mr.values))
                    .then((r) => {

                        //res
                        rest = {
                            n: r.rowCount,
                            nDeleted: r.rowCount,
                            ok: 1,
                        }

                    })
                    .catch((err) => {

                        //rest
                        rest = {
                            n: 1,
                            nDeleted: 0,
                            ok: 0,
                            err: getErrMsg(err),
                        }

                    })

                //cache, 該筆之語句已執行(各筆自行提交, 不待整批結束): 於發出該筆之error事件之前先清快取, 令事件內之讀取不取得已刪除之各筆(R4)
                if (useCache) {
                    clearCache()
                }

                //emit, 逐筆失敗於該筆結果定案後發出, 每筆一次; 給複本, 訂閱函數改寫之不影響其後之change事件
                if (rest.ok === 0) {
                    emitError('del', copyForEvent(v), rest.err)
                }

                return rest
            })

        }
        catch (err) {
            isErr = true
            res = err
        }
        finally {
            if (client !== null) {
                //關閉連線之失敗不取代結果或原錯誤(R23, pgClose)
                await pgClose(client, 'del')
            }
            client = null
        }

        //update
        if (useCache) {
            clearCache()
        }

        //emit
        if (!isErr) {
            emitChange('del', data, res)
        }

        //check
        if (isErr) {

            //emit, 整批性錯誤於reject之前發出
            emitError('del', data, res)

            return Promise.reject(res)
        }

        return res
    }

    /**
     * 依條件刪除多筆數據(破壞性操作，須審慎使用，非必要不用；刪除單筆請用del)，需與del分開，避免未傳數據導致直接刪除全表
     *
     * 使用須知:
     * 1. 不給條件即刪除全部數據: find未給、為undefined或為{}時，刪除資料表內全部數據，不另行確認。給了條件才是部分刪除。
     * 2. 傳了值卻不是條件物件(null、陣列含[]與[{...}]、字串、數值、布林、函數、Date、RegExp、Map、Set、類別實例等)
     *    一律整批reject，不視為{}，不刪除任何數據。
     * 3. 條件僅支援系列白名單: 欄位等值{欄: 純量}(多欄為AND)、欄位運算子$eq $ne $gt $gte $lt $lte(值為純量)與
     *    $in $nin(值為純量陣列)、文件層$and $or(值為條件物件之非空陣列)。純量為字串、有限數值、布林、有效Date；
     *    null僅可用於欄位等值、$eq、$ne。白名單外之運算子($not $nor $regex $options $exists $where $expr $like $ilike $null $notNull $equals $custom等)、
     *    欄位層$and/$or、子查詢、JSON取值鍵與轉型鍵、函數值、Symbol鍵、undefined值、bigint、Buffer、空的$nin/$and/$or等一律整批reject，
     *    訊息為invalid find: 原因 at [路徑]，於連線與送出任何語句之前reject，不刪除任何數據。
     * 4. 與select共用同一檢核與同一條件，select(find)命中之數據即本函數刪除之數據；建議先以select(find)確認命中範圍再刪除。
     * 5. 條件值若來自可能為undefined、null或空陣列之變數，呼叫端須先自行判斷；undefined值會reject而非被忽略，
     *    空的$nin會reject，$in:[]則為恆假(刪除0筆)。
     * 6. 語意差異(SQL式，見README): $ne、$nin(含布林$ne)不命中欄位為NULL之數據(三值邏輯)；MongoDB式後端則會命中。
     *    需明確表達時可用可攜寫法: 排除NULL為{$and:[{f:{$ne:null}},{f:{$ne:x}}]}，含NULL為{$or:[{f:null},{f:{$ne:x}}]}。
     * 7. 欄名一律未限定引用且資料表加固定別名，故拼錯之欄名即使恰為函數名(如concat、to_json)或與資料表同名，皆由PostgreSQL回報欄位不存在(42703)
     *    而不刪除任何數據；系統欄名(ctid、tableoid、xmin、xmax、cmin、cmax)一律以invalid find整批reject。
     *    限制: 視圖輸出欄若取名同系統欄名亦被拒；欄名上限63 bytes以UTF-8計，須為UTF8伺服器編碼；支援PostgreSQL 12以上。
     *
     * n與nDeleted皆為實際刪除筆數，不取全表筆數。條件無命中時回{n:0,nDeleted:0,ok:1}，不視為錯誤。
     * 錯誤一律以錯誤物件reject；資料庫錯誤為PostgreSQL之DatabaseError，code為SQLSTATE(如欄位不存在為'42703')，error事件之訊息為其message。
     * 關閉連線失敗者不影響結果：語句已成功者仍resolve {n,nDeleted,ok}並發change事件，語句失敗者仍以原錯誤reject；關閉之失敗走診斷輸出(標籤client end failed)。
     * 為單一語句，全部刪除或全部未刪除；無回應('query timeout')或連線中斷者無從得知是何者，重試會一併刪除其後新增而符合條件者，須先確認。
     *
     * @memberOf WOrmPostgresql
     * @param {Object} [find={}] 輸入刪除條件物件，不給予find則代表刪除全部數據
     * @returns {Promise} 回傳Promise，resolve回傳刪除結果物件{n,nDeleted,ok}，reject回傳錯誤物件
     */
    async function delAll(find = {}) {
        let isErr = false
        let res = null

        //check, 條件先於連線檢核並正規化(不支援者reject且不刪除任何數據, 見cvFind), 與select經同一檢核
        try {
            find = cvFind(find)
        }
        catch (err) {

            //emit, 整批性錯誤於reject之前發出, 無輸入數據故data為null
            emitError('delAll', null, err)

            return Promise.reject(err)
        }

        //mr, 建句與驗證先於連線(S11)
        let mr = null
        try {
            mr = buildDelete(cl, find)
        }
        catch (err) {
            emitError('delAll', null, err)
            return Promise.reject(err)
        }

        //client
        let client = null

        //connect, 建構驅動之同步拋錯(如網址無法解析)與連線失敗同一通道
        try {

            //connect
            client = pgClient('delAll')
            await pgConnect(client)

        }
        catch (err) {
            isErr = true
            res = err
            client = null
        }

        //check
        if (isErr) {

            //emit, 整批性錯誤於reject之前發出, 無輸入數據故data為null
            emitError('delAll', null, res)

            return Promise.reject(res)
        }

        try {

            // //database, collection
            // let database = client.db(opt.db)
            // let collection = database.collection(opt.cl)

            // //deleteMany
            // res = await collection.deleteMany(find)

            // //res
            // res = {
            //     n: res.deletedCount,
            //     nDeleted: res.deletedCount,
            //     ok: res.acknowledged ? 1 : 0,
            // }

            //mr
            //mr 已於連線前建立
            // console.log('mr', mr)
            // console.log('mr.query', mr.query)
            // console.log('mr.values', mr.values)

            //delAll
            await pgRun(client, pgq(mr.query, mr.values))
                .then((r) => {

                    //res
                    res = {
                        n: r.rowCount,
                        nDeleted: r.rowCount,
                        ok: 1,
                    }

                })
                .catch((err) => {
                    isErr = true
                    res = err
                })

        }
        catch (err) {
            isErr = true
            res = err
        }
        finally {
            //關閉連線之失敗不取代結果或原錯誤(R23, pgClose)
            await pgClose(client, 'delAll')
            client = null
        }

        //update
        if (useCache) {
            clearCache()
        }

        //emit
        if (!isErr) {
            emitChange('delAll', null, res)
        }

        //check
        if (isErr) {

            //emit, 整批性錯誤於reject之前發出
            emitError('delAll', null, res)

            return Promise.reject(res)
        }

        return res
    }

    //save
    ee.createTable = createTable
    ee.select = select
    ee.selectByPk = selectByPk
    ee.insert = insert
    ee.insertBulk = insertBulk
    ee.save = save
    ee.del = del
    ee.delAll = delAll

    return ee
}


export default WOrmPostgresql
