# Stock Test

日経平均、TOPIX、個別銘柄の日足CSVをSupabaseに保存し、直近6ヶ月のローソク足チャートを表示するWebアプリです。

## セットアップ

1. SupabaseでSQLエディタを開き、`supabase/migrations/202609220001_create_daily_prices.sql`を実行します。
2. `.env.example`を参考に`.env`を作り、`VITE_SUPABASE_URL`と`VITE_SUPABASE_ANON_KEY`を設定します。
3. 依存関係を入れて起動します。

```bash
npm install
npm run dev
```

## CSV取り込み

アップロード欄で日経平均、TOPIX、個別銘柄のCSVを選択すると、`daily_prices`に保存します。個別銘柄は複数ファイルを同時に選択でき、ファイル名の括弧内から銘柄コードを判定します。`symbol`と`trade_date`の組み合わせを一意制約にしているため、同じ日付の重複レコードはスキップされます。

## チャート仕様

- 日経平均とTOPIXは2列でローソク足を表示します。
- 個別銘柄は2列でローソク足、5EMA、20EMA、40EMAを表示します。
- 20EMA乖離率を計算し、終値が20EMAを上抜けて20EMAが上向きのときに「買い」、終値が20EMAを下抜けて20EMAが下向きのときに「売り」を表示します。
- 上昇足は赤、下落足は緑で表示します。

## Render

`render.yaml`を使うとRender Static Siteとしてデプロイできます。Render側の環境変数に`VITE_SUPABASE_URL`と`VITE_SUPABASE_ANON_KEY`を設定してください。
