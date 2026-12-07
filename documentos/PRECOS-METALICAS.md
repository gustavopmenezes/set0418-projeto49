# Referência de Custos — Estruturas Metálicas (SINAPI 10/2026 SP)

Base oficial extraída diretamente de `SINAPI_Referência_2026_10.xlsx` (`SHA-256: e94ed8de1ca20f96464682f6186f4c574f387f4fc2f92bca350b8995884d5d5e`), referência **10/2026**, UF **SP (São Paulo)**, encargos **SEM DESONERAÇÃO**.

Os preços seguem separação rigorosa entre:
1. **`sinapi`**: preço direto de insumo (`ISD`) ou composição (`CSD`) em SP;
2. **`analitica_sinapi`**: composição montada a partir de insumos e mão de obra oficiais do SINAPI 10/2026 (aço, eletrodo E7018, jateamento, pintura epóxi, serralheiro, soldador, montador, ajudante e guindaste 30 t) com horas/perdas de oficina documentadas;
3. **`hipotese_mercado`**: itens ou acréscimos sem correspondência direta no catálogo SINAPI (sobretaxa ASTM A572 Gr. 50, chapas grossas usinadas / chumbadores Ø32, trilho ferroviário TR-37 + grampos).

---

## 1. Preços Oficiais Extraídos do SINAPI 10/2026 (SP — Sem Desoneração)

### 1.1 Insumos (`ISD`, coluna SP)

| Código | Descrição SINAPI | Unid. | Custo SP (R$) | Emprego no estudo |
|---|---|---|---:|---|
| `40424` | Chapa de aço carbono laminado a quente estrutural | KG | 8,92 | Perfis soldados `VS` / `PSA`, consoles, chapas |
| `4777` | Cantoneira de aço abas iguais (1/8" a 1/4") | KG | 8,30 | Banzos, diagonais, montantes e contraventos `2L` |
| `43083` | Perfil "U" enrijecido chapa dobrada (referência base `104314`) | KG | 8,96 | Base de custo das terças e longarinas `U` |
| `10997` | Eletrodo revestido AWS E7018 Ø 4,00 mm | KG | 45,36 | Soldagem estrutural em oficina e campo |
| `134` | Graute cimentício para uso geral | KG | 1,67 | Nivelamento sob placas de base B1, B2 e B3 |
| `40740` | Telha galvalume termoacústica PU | M² | 172,67 | Insumo da composição `94216` |
| `651` | Bloco de vedação de concreto 14×19×39 cm | UN | 4,18 | Insumo da composição `103318` |

### 1.2 Composições (`CSD` + `Analítico`, coluna SP)

| Código | Descrição resumida SINAPI | Unid. | Custo SP (R$) | Mat / MO / Eq | Emprego no estudo |
|---|---|---|---:|---|---|
| `104314` | Trama de aço composta por terças (fornecimento e montagem) | KG | 12,46 | 77,6% / 22,4% / 0% | Terças `U 152×12,2` e longarinas `U 152×15,6` |
| `100716` | Jateamento abrasivo com granalha de aço em fábrica | M² | 25,66 | 74,7% / 25,3% / 0% | Preparação superficial dos perfis estruturais |
| `100727` | Pintura tinta epóxi de fundo pulverizada em fábrica (1 demão) | M² | 30,46 | 94,2% / 5,8% / 0% | Proteção anticorrosiva de oficina |
| `100751` | Pintura tinta epóxi acabamento pulverizada em fábrica (2 demãos) | M² | 46,67 | 92,4% / 7,6% / 0% | Acabamento epóxi industrial |
| `107790` | Solda filete E7018 em solo (referência por metro linear) | M | 82,40 | 60,7% / 39,3% / 0% | Referência de produtividade de solda estrutural |
| `101451` | Serralheiro com encargos complementares | H | 37,73 | — (100% MO comp.) | Corte, furação e montagem em oficina |
| `101453` | Soldador com encargos complementares | H | 43,91 | — (100% MO comp.) | Soldagem de perfis `VS`/`PSA` e nós de treliça |
| `101418` | Montador de estruturas metálicas com encargos | H | 35,62 | — (100% MO comp.) | Içamento, prumo e torqueamento em obra |
| `88240` | Ajudante de estrutura metálica com encargos | H | 33,38 | — (100% MO comp.) | Apoio em oficina e montagem em obra |
| `89272` | Guindaste hidráulico autopropelido 30 t (`CHP` diurno) | H | 231,08 | 18,0% / 12,4% / 69,6% | Içamento de pilares, vigas de rolamento e treliças |
| `89273` | Guindaste hidráulico autopropelido 30 t (`CHI` diurno) | H | 114,14 | 7,0% / 25,1% / 67,9% | Espera produtiva do guindaste durante fixação |
| `96521` | Escavação mecanizada de bloco de coroamento / sapata | M³ | 50,14 | 6,1% / 93,9% / 0% | Abertura das cavas dos blocos B1, B2 e B3 |
| `96619` | Lastro de concreto magro 5 cm | M² | 38,70 | 62,3% / 37,3% / 0,4% | Regularização de fundo de cava |
| `96540` | Fôrma de bloco em chapa compensada resinada | M² | 154,46 | 39,8% / 60,2% / 0% | Fôrma lateral dos blocos de fundação |
| `104915` | Armação de bloco em aço CA-50 | KG | 8,82 | 95,1% / 4,9% / 0% | Armadura dos blocos B1 (`fck = 25 MPa`) |
| `96557` | Concretagem de bloco com bomba | M³ | 731,30 | 96,1% / 3,9% / 0% | Concretagem bombeada dos blocos B1, B2 e B3 |
| `94216` | Telhamento telha metálica termoacústica 30 mm c/ içamento | M² | 215,18 | 93,9% / 6,1% / 0% | Cobertura do galpão (escopo completo) |
| `103318` | Alvenaria de vedação bloco vazado concreto 14×19×39 cm | M² | 117,57 | 56,7% / 43,3% / 0% | Embasamento periférico até +2,20 m (escopo completo) |
| `94228` | Calha chapa aço galv. nº 24 corte 50 cm | M | 97,00 | 67,8% / 32,2% / 0% | Drenagem de beiral (escopo completo) |
| `94231` | Rufo chapa aço galv. nº 24 corte 25 cm | M | 55,40 | 63,9% / 36,1% / 0% | Arremate de platibanda e oitões (escopo completo) |

---

## 2. Composições Analíticas e Hipóteses de Mercado (`R$/kg` CD)

Para não atribuir ao SINAPI itens que ele não tabela por quilo montado (perfis pesados soldados `VS`/`PSA`, treliças soldadas em dupla cantoneira `2L`, trilhos `TR-37` e chapas grossas usinadas), cada família estrutural recebe composição explícita com horas de oficina/montagem e área específica real de pintura epóxi (**R$ 102,79/m²** = jateamento `100716` + fundo `100727` + acabamento 2 demãos `100751`):

| Família estrutural | Origem | Material (R$/kg) | Mão de Obra (R$/kg) | Equipamento (R$/kg) | **Custo Direto (R$/kg)** | **PV c/ BDI 22,12% (R$/kg)** |
|---|---|---:|---:|---:|---:|---:|
| Perfis soldados (`VS`, `PSA`, consoles) | `analitica_sinapi` | 12,45 | 7,89 | 1,92 | **22,26** | **27,18** |
| Treliças em dupla cantoneira (`2L`) | `analitica_sinapi` | 13,09 | 8,42 | 2,01 | **23,52** | **28,72** |
| Terças e longarinas (`U`) c/ pintura epóxi | `sinapi_mais_pintura` | 11,82 | 2,96 | 0,00 | **14,77** | **18,04** |
| Contraventamentos (`Ø19` / `2L`) | `analitica_sinapi` | 12,11 | 5,37 | 0,94 | **18,42** | **22,49** |
| Oitões laminados (`W` A572 Gr. 50) | `hipotese_mercado` | 13,49 | 5,59 | 1,40 | **20,47** | **25,00** |
| Bases espessas + chumbadores Ø32 | `hipotese_mercado` | 13,53 | 6,45 | 1,43 | **21,41** | **26,15** |
| Trilho ferroviário `TR-37` + fixação | `hipotese_mercado` | 13,80 | 1,85 | 0,85 | **16,50** | **20,15** |

---

## 3. BDI Adotado (TCU Acórdão nº 2622/2013 — Plenário)

- **BDI padrão (Construção de Edifícios — valor médio TCU):** **22,12%** (`1º quartil = 20,34%`; `3º quartil = 25,00%`).
- **BDI diferenciado (Fornecimento relevante de estrutura pré-fabricada — Acórdão TCU 2622/2013):** **16,80%**, avaliado na matriz de sensibilidade para comparar obras onde o fornecimento industrial direto é faturado sob BDI reduzido.
