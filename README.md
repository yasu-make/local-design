# local-design

ローカルで動く簡易ベクターデザインツールです。ブラウザのエディタ、CLI、MCP から同じ `*.design.json` を読み書きし、PNG / SVG を書き出せます。クラウド、アカウント、テレメトリはありません。エディタの UI は英語です。

対象: macOS + Node.js LTS。起動は次のどれか一つです。

```bash
npm ci
npm run dev
# または
npx tsx src/cli/index.ts open ./example.design.json
```

ブラウザで `http://127.0.0.1:4173/?file=/絶対パス/example.design.json` を開きます。パス未指定なら Open 画面から開けます。

## MCP の登録

リポジトリをクローンした絶対パスを `REPO` に置き換えてください。stdio で起動します。

Claude Code (`~/.claude.json` またはプロジェクトの `.mcp.json`):

```json
{
  "mcpServers": {
    "local-design": {
      "command": "npx",
      "args": ["tsx", "src/mcp/index.ts"],
      "cwd": "REPO"
    }
  }
}
```

Cursor (`~/.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "local-design": {
      "command": "npx",
      "args": ["tsx", "/絶対パス/local-design/src/mcp/index.ts"]
    }
  }
}
```

ビルド後は `node dist/mcp/index.js` でも同じです。

## MCP ツール

編集系（`add_nodes` / `update_nodes` / `group_nodes` / `duplicate_nodes` / `boolean_op` / `reorder_nodes` / `delete_nodes` / `ungroup_node`）の既定レスポンスは `{ "ids": [{ "id", "parent" }], "warnings" }` です。作った・変えたノード（ネストした子も含む）の id だけ返します。全文が要るときだけ `return: "full"` を付けます。JSON はインデントなし、既定値は省略、数値は小数 2 桁です。`childIds` とネストした `children` は同時に返しません。

単一対象は `id`、複数は `ids` です（`nodeId` / `groupId` はありません）。書き出しの選択も `ids` です。フレームの絞り込みはこれまで通り `frameId` / `frameIds` です。

未知のパッチキーは拒否し、近い名前を提案します（`fil` → `fill`、`colour` → `color`）。レイアウト警告は `{ "code": "near_edge" | "off_center", "contentBounds", "dx", "dy", "suggest" }` です。`export_png` / `export_svg` / `export_all` は、同じパスへの前回書き出しとバイト列が一致すると `unchangedSincePrevious: true` です。

長いレシピ（グラデーション、効果、硬い光沢、クリップ、アウトライン / シーム / role、レスポンス形）は `help` ツールの `topic` にあります。`add_nodes` の説明は短くし、座標ルールの詳細は `help` の `coordinates` を見てください。`update_nodes` の座標も `add_nodes` と同じです。

## 座標と既定値（エージェント向け）

- 原点は親（フレームまたはグループ）の左上です。
- ノードの `x` `y` は、親座標におけるローカル原点です。省略時は **0,0** です（40,40 にはしません）。
- `path.d` と線の `x1,y1,x2,y2` は **ノードローカル座標** です。`x=0,y=0` なら親座標と一致します。
- `width` `height` は選択ハンドル用の箱です。描画のクリップには使いません。線のストロークは箱の外にはみ出して描画されます。
- **新規ノードの `stroke` は種類を問わず `null`（線なし）** です。指定しない限り 2px の `#222222` は付きません。線や塗りなしパスは `stroke` をセットするまで見えません。
- `strokeWidth` の既定は 1 です。`stroke` が `null` のあいだは使いません。
- 塗り（rect / ellipse）の既定は `#4A90D9`。path の塗り既定は `null`。

## CLI 例

```bash
npx tsx src/cli/index.ts create ./icon.design.json --name Gem --width 512 --height 512 --fill none
npx tsx src/cli/index.ts add-frame ./icon.design.json --name 'Frame 2' --width 512 --height 512 --fill none
npx tsx src/cli/index.ts update-frame ./icon.design.json <frame-id> --width 512 --height 512 --fill none
npx tsx src/cli/index.ts add-node ./icon.design.json --type rect --x 40 --y 40 --width 120 --height 80 --fill '#4A90D9'
npx tsx src/cli/index.ts add-node ./icon.design.json --type path --json '{"type":"path","d":"M 0 0 L 40 40","stroke":"#222222","strokeWidth":8,"strokeAlign":"outside"}'
npx tsx src/cli/index.ts duplicate ./icon.design.json <id> --dx 24 --dy 24
npx tsx src/cli/index.ts boolean ./icon.design.json union <id> <id> --radius 8
npx tsx src/cli/index.ts reorder ./icon.design.json <id> --to front
npx tsx src/cli/index.ts export-all ./icon.design.json --out-dir ./out --formats png,svg --scales 1,2 --transparent --asset-root ./assets
npx tsx src/cli/index.ts open ./icon.design.json
```

`create --no-frame` で空のページだけ作れます。そのあと `add-frame` してください。

## エディタ

ツールバーは Select / Rectangle / Ellipse / Line / Pen / Text / Image のアイコン（ツールチップ付き）です。操作は Undo / Redo / Group / Ungroup / Duplicate / Save / Export。左パネルは Frames と Layers、右パネルは Properties。書き出しダイアログは Export（単体と All frames）です。

- 未保存はステータスバーに Unsaved と出ます。
- 外部でファイルが変わると警告し、Reload で読み直します。未保存の変更は破棄されます。
- 書き出しに失敗すると Export failed と出し、出力先の確認を促します。

## ファイル形式

1 ファイル = 1 文書。拡張子は `.design.json`。SVG に近い JSON です。`version` は `1` のままです。既存の v0.1 文書は追加フィールドなしでも開けます。

- `version` / `name` / `revision`
- `pages[]` → `frames[]`（アートボード）→ `children[]`（ノード）
- フレーム: `id` `name` `x` `y` `width` `height` `fill`（`null` で透明）
- ノード種別: `rect` `ellipse` `line` `path` `text` `image` `group`
- 共通: `id` `name` `x` `y` `width` `height` `rotation` `scaleX` `scaleY` `opacity` `visible` `locked` `effects` `strokeAlign` `strokeLineJoin` `strokeLineCap` `pivotX` `pivotY` `seam` `role` `blendMode`
- 塗り・線 (`fill` / `stroke`):
  - ソリッド: `#RGB` / `#RRGGBB` / `#RRGGBBAA`
  - なし: `null`
  - 線形: `{ "type": "linear", "angle": 90, "stops": [{ "offset": 0, "color": "#fff" }, { "offset": 1, "color": "#00f" }] }`
    - `angle` は度。0 が左→右、90 が上→下。`x1,y1,x2,y2`（0–1）を直接指定してもよい
    - 硬いハイライト: 同じ `offset` に 2 つの stop を並べる（例 `0.4` の白の次に `0.4` の透明）。resvg 向けに 2 つ目はわずかにずらして出す
  - 放射: `{ "type": "radial", "cx": 0.35, "cy": 0.3, "r": 0.7, "stops": [...] }`
- `blendMode`: SVG の `mix-blend-mode`（`multiply` `screen` `overlay` など）。8 桁 HEX のアルファは `fill-opacity` / `stroke-opacity` になる
- `strokeAlign`: `inside` | `center`（既定）| `outside`
- `strokeLineJoin`: `miter` | `round` | `bevel`、`strokeLineCap`: `butt` | `round` | `square`
- `effects`（`blur` は SVG の `stdDeviation`）:
  - `{ "type": "dropShadow", "x": 0, "y": 6, "blur": 8, "spread": 0, "color": "#000000", "opacity": 0.45 }`（クリップグループでも付く。親にアウトラインがあるときはリングの外側に落ちる）
  - `{ "type": "outerGlow", "blur": 10, "spread": 2, "color": "#6EC8FF", "opacity": 0.85 }`
  - `{ "type": "innerShadow", "x": 0, "y": 4, "blur": 6, "color": "#000000", "opacity": 0.35 }`
  - `{ "type": "innerGlow", "blur": 8, "color": "#FFFFFF", "opacity": 0.55 }`
  - `{ "type": "layerBlur", "blur": 4 }`
- グループ:
  - `rotation` / `scaleX` / `scaleY` は子全体の変換。回転・拡縮の中心は **中身の中心**（パス `d` の箱、クリップを無視した子の座標を含む。`pivotX` `pivotY` で明示可）。`get_node` / `list_nodes` とレイアウト警告の箱だけクリップ後
  - 幅・高さを省略したグループは中身から箱のサイズだけ決める。**グループの x/y や子の座標はずらさない**
  - `outline`: `{ "stroke": "#222222", "strokeWidth": 10, "strokeLineJoin": "round", "detail": false }` で、見える本体の **外側リング**（子同士の重なりでできた内部境界は塗らない。半透明のガラス越しに内側の本体リングが出ない）。boolean の subtract で開いた穴の内側は **シームだけ**（太いリングは付けない）。錠前のツルや袋の持ち手のような開いた湾は太いリングのまま。`detail: true` で接線のシーム（上に重なったパーツに隠れた辺は描かない）。`detailWidth` はシーム幅（省略時はアウトラインより細い）
  - `seam: false` はグループでもパスでも **そのパーツのシームだけ** 消す（外側アウトラインには残る）。親の `outline.detail` がオフならシームはもともと出ないので、`update_nodes` は `seam_no_effect` を返す。`role: "decor"` はアウトラインもシームもシルエットも付かない。ハイライトだけ decor にする
  - `clip: true` で **先頭の子が残りをクリップ**（先頭は描画しない）。クリップの外には一切描かない。外側アウトラインは子の後ろ（重なったパーツのリングが前面に出ない）。シームは隠れていない辺だけ子の前。SVG の `clipPath` には図形だけを入れ、`<g>` は使わない
- `add_nodes` で幅・高さを省略した group / path は **中身の描画箱からサイズを決める**（原点からの最大座標ではない。クリップグループはマスク後の箱）。既定の 120×80 で切らない
- `update_nodes` で path の `d` だけ変えると幅・高さを描画箱からやり直す。線の `x1..y2` も同様。`type` の変更はエラー
- `boolean_op` の `radius` は各頂点を丸め、**元の外接箱に合わせる**（ギアの歯が一つの塊になったり、全体が縮んだりしない）
- `outerGlow` は形が囲む穴の中を塗らない
- `path.d` はノードローカル座標の SVG パス。パスの描画はノード箱でクリップしない。半径 0 の弧（`A 0 0 ...`）はエラー
- 書き出し（export / preview）は、実際に描画される箱（クリップで隠れた分は除く、グループの回転・拡縮を含む）がフレーム端の約 4% 以内、または明らかに中央からずれていると数値付きの `warnings` を返す
- `image.src` は data URL、またはローカルパス。HTTP の `/api/asset` は **文書ディレクトリ以下のみ**（外は 403）。CLI / MCP の書き出しは文書フォルダに加え、作業ディレクトリ、`--asset-root` / `assetRoots`、環境変数 `LOCAL_DESIGN_ASSET_ROOTS` を許す。拒否時のエラーに直し方を書く
- フレームの `fill: null` は PNG/SVG とも **既定で透明**（白で潰さない）。白背景にしたいときは `fill` を色にするか `transparent: false` を明示する

既定値は `src/constants.ts` に集約しています。

## アイコンの作り方（エージェント向け）

Roblox シミュレーター風の厚塗りアイコンは、次の順が安定します。

1. `create_document` で **512×512、`fill: null`（透明）** のフレームを 1 つだけ作る。既定の 800×600 白フレームは使わない。
2. 形は `rect` / `ellipse` / `path` を重ね、`boolean_op` の `union` / `subtract` で 1 つの path にする。
3. 塗りは放射グラデーション（ハイライトを `cx,cy` でずらす）か線形グラデーション。`stroke` は `null` のまま。
4. その path を `group_nodes` し、グループに:
   - `outline`: 太い暗色（例 `#1a1a1a`、幅 12–20、`strokeLineJoin: "round"`）
   - `effects`: `outerGlow`（色は塗りに合わせる）と、必要なら `innerShadow`
5. 光沢は別の楕円をグループに入れ、`clip: true` の子グループで本体にクリップする。硬い反射は同じ offset の stop を 2 つ。ハイライトだけ `role: "decor"`（本体には付けない。decor にはアウトラインもシームも出ない）。内側の液体などのシームが不要なら、そのグループかパスに `seam: false`。
6. `export_all` で PNG 1x/2x と SVG を同じフォルダへ。パターン既定は `{name}@{scale}x.{ext}`。

MCP の例（要点）:

```json
{
  "path": "/tmp/gem.design.json",
  "name": "Gem",
  "frame": { "name": "Gem", "width": 512, "height": 512, "fill": null }
}
```

```json
{
  "id": "<group-id>",
  "patch": {
    "outline": { "stroke": "#1a1a1a", "strokeWidth": 18, "strokeLineJoin": "round" },
    "effects": [{ "type": "outerGlow", "blur": 14, "spread": 2, "color": "#7ad7ff", "opacity": 0.9 }]
  }
}
```

`boolean_op` のオペランドは同じ親の兄弟である必要があります。`subtract` は先頭 id から残りを引きます。先頭 id の塗り・グラデーション・不透明度・重なり順を結果が引き継ぎます。`radius` で角を丸めます。重なり順だけ変えるときは `reorder_nodes`（`forward` / `backward` / `front` / `back` / `index`）を使います。

作例（グラデーション + グループアウトライン + グロー + 硬いハイライト `docs/samples/shine.png`）は `docs/samples/` にあります。

## 同時編集

- CLI / MCP / エディタはどれもディスク上の JSON を直接読み書きします。エディタが開いていなくても操作できます。
- 保存は一時ファイルへ書いたあと `rename` するので、読み取り中に途中の JSON は見えません。
- 同時に書いた場合は **後から完了した書き込みが残ります**。マージはしません。
- エディタはファイルを監視します。自分の保存以外の変更なら自動で読み直します。未保存の編集があるときに外部変更が入ると警告し、自動では上書きしません。
- エディタは 400ms の自動保存です。短い間隔の外部書き込みと重なると、後勝ちになります。

## テスト

```bash
npm ci
npm test
```

作例 PNG の再生成は `npx tsx scripts/render-samples.ts` です。MCP の `tools/list` サイズは `npx tsx scripts/measure-mcp.ts` で測れます。
