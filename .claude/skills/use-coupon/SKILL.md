---
name: use-coupon
description: 把「用掉一張炸雞券」記錄下來：列出可用的券、經使用者確認後寫入 data/Monkey/rewards/redemptions.json、重建頁面並 commit。當使用者說要用掉/兌換/吃掉炸雞券，或問還有幾張券時使用。
---

# 用掉一張炸雞券

只有 Monkey 有炸雞券。券的種類、資料格式與驗證規則以 [monkey-fried-chicken-award.md](../../../docs/specs/monkey-fried-chicken-award.md) 為準。

**先確認，再寫檔。** 使用者確認前不得修改 ledger，也不得 commit。

## 流程

1. 執行 `node scripts/list_coupons.js` 取得 `available`、`used` 與 `problems`。不要自己推算券
2. `problems` 非空時停下來，先跟使用者處理既有問題
3. 先進先出：挑 `available` 的最後一筆（最舊）。使用者指定某一張時，說明一律先進先出。用 n 張就從最舊的挑 n 張
4. `used_on` 用今天，除非使用者講了日期。日期早於該券取得日時停下來問
5. `note` 只記使用者主動說的內容，沒說就填 `null`。不要追問，也不要自己編
6. 用繁體中文列出確認訊息，取得同意後才寫檔

沒有可用的券時，告訴使用者本週 quest 還差多少，不寫任何東西。使用者問的是 Captain 時，說明 Captain 沒有獎勵系統。

### 確認訊息

```text
用掉 1 張炸雞券

券：quest:2026-08-03（取得日 2026-08-08）
用掉日期：2026-08-10
吃了：繼光香香雞

用掉後還剩 2 張可用。以上正確嗎？確認後我就寫入並更新頁面。
```

沒有 note 時省略「吃了」那一行。

## 特別券

特別券會繞過達標規則，只有使用者明確要求時才核發。核發時 append 一筆到 `data/Monkey/rewards/grants.json`，確認流程同上。

## 確認後

1. 在 `data/Monkey/rewards/redemptions.json` 最後 append 一筆，不動既有內容
2. 執行 `node scripts/build_dashboard.js Monkey`。build 失敗代表資料有問題，修資料，不要繞過檢查
3. Git 流程遵守專案根目錄 `CLAUDE.md`
