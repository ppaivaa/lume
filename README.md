# Lume

A Lume avisa-te de três coisas, todas as manhãs:

- **Artigos novos** nos teus temas de investigação (os que escolhes e, se quiseres, os do teu perfil).
- **Citações** dos teus trabalhos, com o artigo que te citou e qual dos teus foi citado.
- **Conferências e workshops** da tua área, com o prazo de submissão.

Funciona no iPhone e no Mac como uma app (é uma web app), com notificações push. Uma tarefa diária no GitHub Actions faz a procura e envia os avisos, por isso não precisa de servidor nem custa nada.

**Abrir:** https://ppaivaa.github.io/lume/

## Instalar

- **iPhone ou iPad:** abre o endereço no **Safari**, toca em Partilhar › **Adicionar ao ecrã principal**, e abre a Lume a partir do ícone. As notificações só funcionam assim.
- **Mac:** no **Safari**, Ficheiro › **Adicionar à Dock**.

## Configurar (uma vez)

1. **GitHub Pages:** no repositório, Settings › Pages › *Deploy from a branch* › `main` e `/ (root)`.
2. **Chave do OpenAlex** (gratuita, opcional mas recomendada, porque dá mais margem diária): cria conta em https://openalex.org/signup, copia a chave em https://openalex.org/settings/api-key e guarda-a em Settings › Secrets and variables › Actions › *New repository secret*, com o nome `OPENALEX_API_KEY`.
3. **Chaves das notificações:** os segredos `VAPID_PRIVATE_KEY` e `SUBSCRIPTIONS_PRIVATE_KEY` ficam no mesmo sítio. As metades públicas já estão em `config.json`.
4. **Token para a app:** GitHub › Settings › Developer settings › Personal access tokens › **Fine-grained tokens** › Generate new token.
   - Repository access: **Only select repositories** › `lume`.
   - Permissions › Repository permissions › **Contents: Read and write** e **Actions: Read and write**.
5. Na Lume, toca na roda dentada: escreve o teu **ORCID**, os **temas** e as **palavras-chave das conferências**, cola o token e toca em **Guardar e procurar agora**. A primeira procura demora 1 a 2 minutos.
6. Ainda nas Definições, toca em **Ativar notificações**. Faz isto em cada dispositivo (iPhone e Mac).

A primeira procura só regista o que já existe, para não te encher de avisos. A partir daí, só recebes o que for novo.

## Como funciona

| Parte | Ficheiro |
|---|---|
| App (iPhone e Mac) | `index.html`, `sw.js`, `manifest.webmanifest` |
| As tuas definições | `config.json` (editado pela app) |
| Resultados | `data/feed.json` (escrito pela tarefa diária) |
| Dispositivos com notificações | `data/devices/*.json`, encriptados |
| Tarefa diária | `.github/workflows/update.yml` e `scripts/update.mjs` |

- **Artigos:** OpenAlex, procura no título e no resumo, publicados nos últimos 7 dias (podes mudar). Os teus próprios artigos ficam de fora.
- **Citações:** o ORCID leva ao teu perfil no OpenAlex. O Google Scholar não tem uma forma pública de ser consultado, por isso não é usado. As autocitações aparecem marcadas e não geram avisos.
- **Conferências:** WikiCFP, só eventos futuros. Cada evento pode ir para o Calendário com um alerta 7 dias antes do prazo.
- A tarefa corre todos os dias às 7h15 em Lisboa (8h15 no verão), sempre que mudas as definições, e quando tocas em **Procurar novidades agora**.

## Privacidade

O ORCID e os temas ficam em `config.json`, num repositório público (é público para o GitHub Pages ser gratuito). As subscrições de notificações estão encriptadas com uma chave que só a tarefa do GitHub tem. O token fica só no dispositivo onde o colas. O que guardas, arquivas e lês fica só nesse dispositivo.

## Testes

```
cd scripts && npm ci && node --test
```
