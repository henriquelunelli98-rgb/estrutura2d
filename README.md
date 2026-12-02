# Estrutura 2D — análise estática e dimensionamento

Aplicativo (web, instalável e **offline**) para simular estruturas planas no estilo do Ftool, com os critérios da planilha
de cálculo (FS = 3 sobre o escoamento, τadm = 0,577·σadm, von Mises, flecha L/800, ψ = 1,2, ASME BTH-1).

## Abas

| Aba | O que faz |
|---|---|
| **Viga** | Apoios (articulado, rolete, engaste) e forças onde quiser, com sentido (↓ ↑ → ← ou ângulo), distribuídas e momentos. |
| **Pórtico** | 2 pilares + viga: momentos nas uniões pilar–viga e nas bases, reações, deslocamento no topo. |
| **Treliça** | Pratt, Howe ou Warren: maior tração e compressão (com flambagem), reações. |
| **Perfil L** | L invertido (vertical + braço horizontal): **momento na união** e **P·L do braço**, momento na base; base engastada ou pendurado pelo olhal. |
| **Gancho C** | Garfo + coluna + braço superior com olhal no CG; cantos curvos (viga curva, Winkler-Bach). |
| **Chapa com furos** | Olhal / chapa com furo para pino: corte do pino, esmagamento, seção líquida e rasgamento. |
| **Modelagem livre** | Editor estilo Ftool para qualquer estrutura plana e para ajustar à mão os modelos das abas. |

Em cada aba: parâmetros (medidas, apoios, forças), **seção de cada parte** (tubo quadrado, retangular, redondo, chapa,
**viga caixão**, perfil W, barra), resultados principais com **conferência à mão**, e **Dimensionar** (a seção mais leve
que atende, testando a família inteira). Na Modelagem livre, selecione uma barra e use "Dimensionar esta barra".

## Usar no celular e no computador (sem internet)

Abra o endereço do GitHub Pages do projeto uma vez com internet e instale:
- **iPhone / iPad (Safari):** Compartilhar → **Adicionar à Tela de Início**.
- **Android (Chrome):** menu ⋮ → **Instalar app** (ou "Adicionar à tela inicial").
- **Computador (Chrome / Edge):** ícone de instalar na barra de endereço (ou menu → Instalar Estrutura 2D).

Depois disso o app abre **sem internet**. Sempre que o projeto for atualizado no GitHub, a versão nova é baixada
sozinha na próxima vez que o app for aberto com internet (`sw.js`: rede primeiro, cópia local quando offline).
Também funciona com duplo clique em `index.html` no computador.

## Detalhes (versões anteriores)

## Como usar

Abra **`index.html`** no Chrome ou Edge (duplo clique). Não precisa instalar nada nem ter internet.
O modelo é salvo automaticamente no navegador; use **Salvar** para gerar um arquivo `.e2d.json`.

| Ação | Como |
|---|---|
| Desenhar barras | Ferramenta **Barra** (`B`): clique ponto a ponto. Shift = ortogonal. Esc ou botão direito encerra. |
| Coordenadas exatas | Digite na barra inferior: `0 0`, `@6 0` (relativo), `@3<45` (comprimento<ângulo). Vírgula decimal. |
| Apoios e cargas nodais | Selecione o nó (`V`) → painel **Propriedades**. |
| Seção, rótulas, cargas na barra | Selecione a barra → painel **Propriedades**. Várias barras: Shift+clique ou janela. |
| Resultados | Abas acima do desenho (`1` a `6`): Modelo, Deformada, N, V, M, Verificação. Passe o mouse sobre a barra para ler valores. |
| Memorial | Botão **Memorial / PDF**. |
| Navegar | Roda = zoom · botão do meio/direito ou espaço+arrastar = mover · `F` = enquadrar · `Ctrl+Z`/`Ctrl+Y`. |

## Resultados (como Ftool / SolidWorks Simulation / ANSYS)

- Abas `1`–`7`: Modelo, Deformada (colorida pelo deslocamento, com dx/dy em cada nó), N, V, M (valores nas pontas
  de cada barra e nos máximos), Verificação σ (mapa de aproveitamento) e **Flambagem** (1º modo global e BLF).
- **Sonda** (`P`): clique numa barra para fixar N, V, M, δ e σeq daquele ponto no desenho.
- **Flambagem por barra** (painel da barra): λ, Fa e Pa pela ASME BTH-1 (verificação principal), Euler,
  NBR 8800 / AISC 360 e EN 1993-1-1 — mesmas fórmulas da aba Calc Flambagem. Compressão sem ψ, como na planilha.
  K e comprimento destravado automáticos (editáveis), menor raio de giração (eixo fraco).
- **Flambagem global** no plano: autovalor (K + λ·Kg)·φ = 0, fator de carga crítica BLF (mínimo editável).

## Calculadoras (botão Calculadoras)

Reproduzem as abas Calc da planilha DESENVOLVIMENTO (versão de 17/11/2026) com os mesmos critérios: seções (8 formatos),
tensão admissível / Wx necessário / F/A, **momento fletor e pré-dimensionamento** (perfil mais leve e de menor altura
de cada família), viga / travessão 6 casos (Calc Travessão), **travessão em X**, **travessão em X passante**,
**travessão retangular**, **ganchos** (curvo Winkler-Bach e C/Z), **tenaz tesoura**, cisalhamento puro, pino/olhal,
parafusos ISO 898-1, eslinga e decomposição, alavancas, flambagem e torque. Conferidas contra os valores atuais da planilha
(grupo 16 de `tests.html`). Momento fletor e Flambagem podem puxar os dados da barra selecionada no pórtico.

## Perfis

`js/perfis.js` traz os 222 perfis da aba Calc Perfis (B13:O243): laminados W, HP, I, U, L, H e tubos TQ/TR
(sem raio de canto, como a planilha). Na biblioteca, escolha o tipo "Perfil laminado (catálogo)". Perfis I/U/L sem h·tw
na tabela: informe Av manual. Tubos: Av = 2·e·H.

## Web e celular

Publicado como página privada no claude.ai (abrir logado): https://claude.ai/artifact/XX4KAHHaiFSYesgzWEaioV (v2.0).
Em tela estreita o layout vira coluna (desenho em cima, painel embaixo; no assistente, etapas numa linha rolável e botões
fixos embaixo); dois dedos = zoom/mover. Na versão web, "Reiniciar assistente" pede um segundo clique em vez de confirm(). Dentro do claude.ai o navegador bloqueia download e impressão: Salvar abre
"Salvar / transferir modelo" (copiar/colar) e o memorial em PDF deve ser gerado no computador.
Guia ilustrado: `docs/Estrutura 2D - Apresentacao e guia de uso.pdf` (fonte em `docs/apresentacao.html`) — feito para a
versão 1.x: ainda não mostra o assistente.

## Critérios padrão (aba Critérios, editáveis)

- σadm = fy / FS, FS = 3 (sobre o escoamento); τadm = 0,577·σadm; flecha ≤ L/800.
- σ = |N|/A + |M|/W; τ = k·V/Av; σeq = √(σ² + 3τ²).
- Fator dinâmico ψ = 1,2 **ligado por padrão** e peso próprio **desligado por padrão**, como a planilha (Calc Travessão e
  Calc Momento Fletor: F = kg·g·ψ, sem peso próprio). Vale no pórtico e no assistente; modelos e andamentos salvos antes de
  29/11/2026 são ajustados ao abrir. Com isso a flecha do app = flecha da planilha nos 6 casos (grupo 17 de `tests.html`).
  g = 9,81 m/s².
- Flecha medida por trecho (barras colineares entre apoios/ligações), relativa às extremidades do trecho;
  em balanço, relativa à tangente no engaste.

**Não cobre ainda:** flambagem lateral com torção, flambagem local, combinações de carga, análise de 2ª ordem,
modelagem 3D. Ligações (pino, olhal, parafuso) só pelas calculadoras, não ligadas ao pórtico.

## Estrutura do código

| Arquivo | Conteúdo |
|---|---|
| `js/core.js` | Unidades, formatação, materiais e seções (A, I, W, Av, k) |
| `js/solver.js` | Método da rigidez direta, rótulas por condensação, esforços exatos, deslocamentos, verificação |
| `js/buckling.js` | Flambagem de barra (BTH-1, NBR 8800, EN 1993, Euler) e flambagem global por autovalor |
| `js/calcs.js` | Calculadoras das abas Calc da planilha (inclui travessões X / X passante / retangular, gancho e tenaz) |
| `docs/` | Apresentação e guia de uso (PDF e HTML) com as telas |
| `js/perfis.js` | Banco de perfis laminados (da aba Calc Perfis) |
| `js/render.js` | Desenho do modelo e dos diagramas no canvas |
| `js/app.js` | Interface: edição, seleção, painéis, arquivos, memorial |
| `js/wizcore.js` | Assistente: modelos-base por atividade, validação das etapas, candidatos, comparação (sem DOM) |
| `js/wizard.js` | Assistente: tela das 7 etapas |
| `dist/Estrutura2D/` | Arquivo único `Estrutura2D.html`, LEIA-ME e pacote Electron (`desktop/`) |
| `js/examples.js` | Modelos de exemplo |
| `tests.html` + `js/tests.js` | Validação do solver contra soluções analíticas (abrir no navegador) |
| `tools/servidor.ps1` | Servidor local opcional, só para desenvolvimento |

Unidades internas: N, mm, MPa.
