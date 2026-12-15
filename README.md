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

A current Chrome, Edge, Safari, or Firefox can open it. A desktop browser with WebGPU runs Qwen. A phone, a tablet, or a browser without WebGPU runs a smaller SmolLM2 model on single-thread WASM, with about 384 tokens of history and a short reply, so the page is less likely to be killed. GitHub Pages does not send the headers shared memory needs, so Wolf forces one WASM thread and does not use a proxy worker. The model starts in a module worker on iOS 15 and newer, and on the page itself when that worker cannot start. A reply is slower than a cloud chatbot. It is a small model, so it can be quirky. Wake up Wolf switches to “Waking up...” immediately. If loading throws, a short message stays on screen, the real error is on the Details line, and Try again is there.

## The model

On a desktop with WebGPU, Wolf uses [Qwen2.5-0.5B-Instruct](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct), an Apache 2.0 model from the Qwen team at Alibaba Cloud. The weights are an abliterated edit by [huihui-ai](https://huggingface.co/huihui-ai/Qwen2.5-0.5B-Instruct-abliterated). [onnx-community](https://huggingface.co/onnx-community/Qwen2.5-0.5B-Instruct-abliterated-ONNX) converted them to ONNX. That build's smallest file is q4f16 (`onnx/model_q4f16.onnx`, 474,399,372 bytes). Its q4 and int8 files are larger, so WebGPU keeps q4f16. The tokenizer is 11,421,896 bytes.

Phones and tablets do not use that file. q4f16 is about 486 MB with the tokenizer, which is too big for iOS Safari, and the mixed fp16 weights are a poor fit for WASM. There is no abliterated SmolLM2 ONNX model on Hugging Face. Phones load [onnx-community/SmolLM2-135M-Instruct-ONNX](https://huggingface.co/onnx-community/SmolLM2-135M-Instruct-ONNX), dtype int8 (`onnx/model_int8.onnx`, 135,658,354 bytes, plus `tokenizer.json` at 3,522,656 bytes). The 360M instruct ONNX repo's smallest q4 or int8 file is int8 at 363,115,149 bytes, which is still too big for the phone budget, so a desktop without WebGPU tries that 360M int8 file first and falls back to the 135M int8 file if it throws. The Wolf system prompt, including the hard limits, is the same for every model.

WebLLM's built-in model list does not include these builds. Wolf uses [Transformers.js](https://github.com/huggingface/transformers.js) (Apache 2.0).

The system prompt still tells Wolf to refuse sexual content involving anyone under 18, and to refuse real operational instructions for weapons, explosives, or seriously harming people. Abliteration does not remove those rules from the prompt. A small model will not follow them perfectly.

Apache 2.0 asks you to keep the model's attribution and license notice when you redistribute the weights. This MIT license covers the website code, not the model.

## Open source

The code in this repository is under the MIT license. See [LICENSE](LICENSE).
