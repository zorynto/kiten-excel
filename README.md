<p align="center">
  <img src="./assets/banner.svg" alt="Zorynto Kiten Excel アドイン" width="100%" />
</p>

<p align="center">
  <a href="https://zorynto.com/addons/excel">Excel アドイン詳細</a> ·
  <a href="https://zorynto.com/addons/excel/split-address">Excel 住所分割ガイド</a> ·
  <a href="https://zorynto.com/addons/excel/postal-code">住所から郵便番号</a> ·
  <a href="https://app.zorynto.com/signup">無料 API キー取得</a>
</p>

## 概要

Excel のワークシート上で選んだ 1 列の住所を **[Zorynto Kiten API](https://zorynto.com/models/kiten)** で分解・検証し、正規化住所・郵便番号・緯度経度・検証レベル・2 種類の指紋を右の列へ書き込む Office アドインです。

<p align="center">
  <img src="./assets/flow.svg" alt="Excel アドイン処理フロー" width="100%" />
</p>

## 使い方

1. 住所が入っている **1 列** を選択します（見出し行を含めて構いません）。
2. ホームタブの「住所を整える」から作業ウィンドウを開き、出力したい項目と「要確認」の基準（既定は `L4` 未満）を選びます。
3. [Zorynto ダッシュボード](https://app.zorynto.com/signup) で発行した API キーを入力し、「接続を確かめる」で疎通を確認します。
4. 「住所を整える」を押すと、送信件数と上書き対象セル数が表示されます。確認後「実行する」で処理を開始します。
5. 50 件ごとに結果がシートへ書き込まれます。途中で中止しても、書き込み済みの行はそのまま残ります。

## 書き込みと安全性のルール

- **日付化の防止**: 文字列列は書き込み前に書式を「文字列（`@`）」へ設定するため、`1-2` や `3-10` が日付へ変換されません。
- **キーをブックに保存しない**: API キーはご利用 PC の保存領域にのみ保存され、`.xlsx` ファイル自体には書き込まれません（共用 PC では保存チェックを外してください）。
- **未確定座標は空欄**: 座標が見つからない行は空欄のままにし、`0, 0` は書き込みません。
- **1 回の処理上限**: 最大 5,000 行（それ以上の CSV は [買い切り CSV 一括処理（Pay-As-You-Go）](https://app.zorynto.com/payg) をご利用ください）。

## ビルドと配布

アドインは HTTPS で配信できる静的ファイルとしてビルドされます（Cloudflare Pages 等にそのまま配置可能）。

```bash
git clone https://github.com/zorynto/kiten-excel.git
cd kiten-excel
npm install
ADDIN_ORIGIN=https://your-host.example.jp npm run build
```

`dist/` 一式を `ADDIN_ORIGIN` で配信し、`dist/manifest.xml` を Excel へ読み込みます。

- **Excel（Web）**: 「挿入」→「アドイン」→「アドインのアップロード」
- **Windows / Mac**: Microsoft のサイドロード手順、または Microsoft 365 管理センターの「統合アプリ」から組織展開

## 対応環境・注意事項

- Microsoft 365 および WebView2 対応のモダン版 Excel を対象としています。
- ブラウザから直接 API を呼び出す構成のため、ホスティング先のオリジンと CSP 設定（`public/_headers`）を環境に合わせて確認してください。

## テストと開発

```bash
npm run check   # 型検査 + 自動テスト
npm run build   # dist/ と manifest.xml の生成
```

## 関連リンク

- [Excel アドイン紹介ページ](https://zorynto.com/addons/excel)
- [アドイン不要で CSV を一括処理する（Pay-As-You-Go）](https://app.zorynto.com/payg)
- [その他の Zorynto 公式アドオン](https://github.com/zorynto)

## ライセンス

[MIT License](./LICENSE)
