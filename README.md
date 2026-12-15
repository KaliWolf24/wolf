# Wolf

Wolf is a chat you open in a browser. There is no account and no server-side model. A small open-source language model downloads once, then runs on the visitor's own device. Chats stay in that browser.

Wolf is a wolf-spirit: sassy, sweet, a gamer, mysterious, and a little wild. There is an uncensored mode for adults, with a one-time 18+ confirmation. Two limits stay on in every mode: no sexual content involving minors, and no real instructions for weapons, explosives, or seriously hurting people.

The site code is MIT, copyright 2026 Katie Schley.

The public site is [https://kaliwolf24.github.io/wolf/](https://kaliwolf24.github.io/wolf/). That copy is the static build, published from the `gh-pages` branch.

## Run it locally

You need Node.js 20 or newer.

```bash
npm install
npm run dev
```

Open the local URL Vite prints. It ends in `/wolf/`, the same base path the public site uses, so scripts and the icon resolve. The chat is on screen immediately. The model stays unloaded until you press Wake up Wolf. That first wake downloads about 486 MB. Leave the tab open until the bar finishes. After that, the browser keeps the files cached.

To build the static site:

```bash
npm run build
npm run preview
```

The build lands in `dist/`. Preview it at the `/wolf/` path Vite prints. That folder is what the `gh-pages` branch serves. No API key, no backend, and nothing is billed to run a reply.

A current Chrome, Edge, Safari, or Firefox can open it. A desktop browser with WebGPU runs the model there. A phone, a browser with 4 GB of memory or less, or a browser without WebGPU runs it on single-thread WASM, with a short prompt and a short reply, so the page is less likely to be killed. GitHub Pages does not send the headers shared memory needs, so Wolf forces one WASM thread and does not use a proxy worker. The model starts in a module worker on iOS 15 and newer, and on the page itself when that worker cannot start. A reply is slower than a cloud chatbot. It is a small model, so it can be quirky. Wake up Wolf switches to “Waking up...” immediately. If loading throws, the real error stays on screen with Try again.

## The model

Wolf uses [Qwen2.5-0.5B-Instruct](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct), an Apache 2.0 model from the Qwen team at Alibaba Cloud. The weights here are an abliterated edit by [huihui-ai](https://huggingface.co/huihui-ai/Qwen2.5-0.5B-Instruct-abliterated): a change that makes the model less likely to refuse ordinary requests. [onnx-community](https://huggingface.co/onnx-community/Qwen2.5-0.5B-Instruct-abliterated-ONNX) converted those weights to ONNX for the browser, also under Apache 2.0.

The smallest ONNX file in that repository is q4f16 (`onnx/model_q4f16.onnx`, 474,399,372 bytes). The q4 file is larger (`onnx/model_q4.onnx`, 769,164,744 bytes), and the int8, uint8, fp16, and fp32 files are larger too, so phones and desktops both use q4f16. The tokenizer (`tokenizer.json`) is 11,421,896 bytes. Those files are not in this repository. The browser downloads them from Hugging Face the first time you wake Wolf, then keeps them in its cache.

WebLLM's built-in model list does not include this abliterated build. Wolf uses [Transformers.js](https://github.com/huggingface/transformers.js) (Apache 2.0) so the same weights can run on WebGPU, or on WASM when the device is a phone, low on memory, or missing WebGPU.

The system prompt still tells Wolf to refuse sexual content involving anyone under 18, and to refuse real operational instructions for weapons, explosives, or seriously harming people. Abliteration does not remove those rules from the prompt. A small model will not follow them perfectly.

Apache 2.0 asks you to keep the model's attribution and license notice when you redistribute the weights. This MIT license covers the website code, not the model.

## Open source

The code in this repository is under the MIT license. See [LICENSE](LICENSE).
