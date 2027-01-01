# Lenvik browser-local AI

Lenvik's builder chat uses WebLLM and an open model that runs inside the visitor's browser. It does not call a hosted inference API and does not require an API key.

## Runtime

- Runtime: `@mlc-ai/web-llm`
- Model choices:
  - `Qwen2.5-0.5B-Instruct-q4f16_1-MLC`, estimated 945 MB GPU memory.
  - `Qwen2.5-1.5B-Instruct-q4f16_1-MLC`, estimated 1.6 GB GPU memory.
- Model files are fetched from the public model repository on first use and cached by the browser where supported.
- Inference runs on the visitor's device using WebGPU.
- Prompts and chat history are not sent to an Lenvik AI server. Saved builder drafts remain in browser IndexedDB.

## Device requirements and limits

A supported WebGPU browser and a compatible GPU are required. The first model download needs an internet connection and can be large. Performance depends on the visitor's device, available GPU memory, browser, and model choice. Some devices cannot run either model. Lenvik reports this rather than pretending a local model is running.

The model is a compact assistant, not a hosted frontier model. It can misunderstand instructions. Lenvik uses its existing rule compiler and validation checks for workflow settings. Model output never executes arbitrary code, never sends external actions by itself, and never overrides business safety checks.

## Cost

There is no per-message AI API bill and no inference server for this chat path. The browser performs inference locally. This does not guarantee that third-party model hosting, browser support, or free hosting allowances will remain available forever. The model download consumes the visitor's internet data and local device resources.

## Sources

- WebLLM documentation: https://webllm.mlc.ai/docs/user/get_started.html
- Built-in model list and estimated memory: https://webllm.mlc.ai/models/
- WebLLM source: https://github.com/mlc-ai/web-llm
- Qwen2.5 model family in MLC format: https://huggingface.co/mlc-ai/Qwen2-1.5B-Instruct-q4f16_1-MLC
