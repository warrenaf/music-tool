import {mkdir, copyFile, writeFile, readFile, access, rm} from "node:fs/promises";
import {build} from "vite";
const revision = "751bff37182d3f1213fa05d7196b954e230abad9";
const {createHash} = await import("node:crypto");
const root = "public/inference";
await mkdir(root + "/models/minilm/onnx", {recursive:true});
for (const name of ["config.json","tokenizer.json","tokenizer_config.json","onnx/model_quantized.onnx"]) {
  // The source revision is fixed in the asset manifest. Downloads are verified by HTTPS.
  if (await access(root + "/models/minilm/" + name).then(()=>true,()=>false)) continue;
  const response = await fetch("https://huggingface.co/Xenova/all-MiniLM-L6-v2/resolve/" + revision + "/" + name);
  if (!response.ok) throw Error("Model download failed: " + name + " " + response.status);
  await writeFile(root + "/models/minilm/" + name, new Uint8Array(await response.arrayBuffer()));
}
// Use the WASM-only runtime everywhere. The asyncify build is larger and Transformers.js avoids it
// on Safari below 26 without WebGPU, which includes current iPhone WKWebView builds.
for (const name of ["ort.webgpu.min.mjs","ort-wasm-simd-threaded.asyncify.wasm","ort-wasm-simd-threaded.asyncify.mjs","worker.js"]) {
  await rm(root + "/" + name, {force:true});
}
for (const name of ["ort.wasm.min.mjs","ort-wasm-simd-threaded.wasm","ort-wasm-simd-threaded.mjs"]) {
  await copyFile("node_modules/onnxruntime-web/dist/" + name, root + "/" + name);
}
await copyFile("node_modules/@huggingface/transformers/LICENSE", root + "/TRANSFORMERS-LICENSE");
await writeFile(root + "/ONNX-LICENSE", `MIT License

Copyright (c) Microsoft Corporation

Permission is hereby granted, free of charge, to any person obtaining a copy of
this software and associated documentation files (the "Software"), to deal in
the Software without restriction, including without limitation the rights to
use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
the Software, and to permit persons to whom the Software is furnished to do so,
subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`);
await copyFile("node_modules/@huggingface/transformers/LICENSE", root + "/MODEL-LICENSE");
await writeFile(root + "/MODEL-NOTICE", "Xenova/all-MiniLM-L6-v2 is distributed under Apache-2.0. Original model: sentence-transformers/all-MiniLM-L6-v2. https://huggingface.co/Xenova/all-MiniLM-L6-v2\n".trim());
const modelHash = createHash("sha256").update(await readFile(root + "/models/minilm/onnx/model_quantized.onnx")).digest("hex");
if (modelHash !== "afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1") throw Error("Model checksum mismatch. Remove public/inference and prepare again.");
const runtime = JSON.parse(await readFile("node_modules/onnxruntime-web/package.json","utf8")).version;
const transformers = JSON.parse(await readFile("node_modules/@huggingface/transformers/package.json","utf8")).version;
await writeFile(root + "/manifest.json", JSON.stringify({modelHash,model:"Xenova/all-MiniLM-L6-v2",revision,dtype:"q8",pooling:"mean",normalize:true,runtime,transformers}));
await build({configFile:false,publicDir:false,
  plugins:[{name:"local-onnx-runtime",enforce:"pre",resolveId(source) {
    if(source === "onnxruntime-web/webgpu") return {id:"./ort.wasm.min.mjs",external:true};
  }}],build:{outDir:root,emptyOutDir:false,
  lib:{entry:"inference/worker.ts",formats:["es"],fileName:()=>"worker.js"},minify:true}});
