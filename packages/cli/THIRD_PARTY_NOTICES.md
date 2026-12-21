# Agent Lab CLI third-party notices

The MIT license for original Agent Lab code is in the package's `LICENSE`
file. The bundled libraries and study data retain their own terms below.
Live starters may fetch additional software. Review each starter and its
dependency licenses before execution.

## Zod

The standalone program bundles [Zod](https://github.com/colinhacks/zod).
Its MIT license and copyright notice are included at the top of the
executable and in `dist/ZOD-LICENSE.txt` in the package.

## OpenClaw study data

The 24 `confirm-` requests in the recorded development study use training examples from
[SMCalFlow 2.0](https://microsoft.github.io/task_oriented_dialogue_as_dataflow_synthesis/)
by Semantic Machines and collaborators, Microsoft.
See the [source dataset](https://github.com/microsoft/task_oriented_dialogue_as_dataflow_synthesis/tree/bbd16fe69687b1052a7b5937ee7d20b641f2e642/datasets)
and [Andreas et al., 2020](https://doi.org/10.1162/tacl_a_00333).

The adaptation selects first turns from role-play dialogues, adds fictional
events, time zones and expected outcomes, and records execution results.
The dialogue data and its adaptations are licensed under
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
Retain credit, the license and these change notices when redistributing the
material. Distribute adaptations under the same license. No endorsement is
implied. This license covers the data separately from Agent Lab code.

## es-module-lexer

The CLI uses the JavaScript version of [es-module-lexer](https://github.com/guybedford/es-module-lexer) to detect SDK imports without executing project code.

MIT License
-----------

Copyright (C) 2018-2022 Guy Bedford

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
