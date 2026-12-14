<div align="center">

# SP-Survey Platform

[![Website](https://img.shields.io/badge/🌐-sp--survey.org-blue)](https://sp-survey.org)
[![GitHub](https://img.shields.io/badge/⭐-SP--Survey-black?logo=github)](https://github.com/Sijie-Yang/SP-Survey)
[![Paper](https://img.shields.io/badge/📄-Paper-9cf)](https://www.sciencedirect.com/science/article/pii/S0360132325000514)
[![License](https://img.shields.io/badge/License-MIT_%2B_CC_BY_4.0-green)](LICENSE)

<img src="./public/fig_introduction.png" alt="SP-Survey" width="100%">

**A research-grade platform for visual perception surveys.**  
Design image-based questionnaires in a drag-and-drop admin panel, share a link with participants, and analyze responses with media–answer pairing — no coding required.

🌐 **[sp-survey.org](https://sp-survey.org)** ·
⭐ **[Open source (self-host)](https://github.com/Sijie-Yang/SP-Survey)** ·
📄 **[Paper](https://www.sciencedirect.com/science/article/pii/S0360132325000514)**

<img src="./public/UAL%20Logo.jpg" alt="UAL" height="40">
&nbsp;&nbsp;
<img src="./public/DoA%20Logo.jpg" alt="DoA NUS" height="40">

</div>

---

## Highlights

- **In-browser AI Assistant** — multi-provider Models directory, write-only BYOK keys, three protocols, durable sessions, and conflict-safe draft tools
- **Silicon samples** — VLM personas pretest a frozen draft/media snapshot without entering human responses or quotas
- **ChatGPT / Cursor / Claude via MCP** — optional advanced path using OAuth-protected survey tools
- **No-code survey builder** — image choice, rating, ranking, matrix, annotation, media panels, and custom skill iframes
- **Research templates** — start from peer-reviewed designs (Place Pulse, SPECS, thermal affordance, and more)
- **Cloud media** — upload images (browser-side compression) or import Hugging Face datasets
- **Share & analyze** — live survey links, TrueSkill / reliability metrics, CSV export with `__shown_images`
- **Paper library** — browse urban-perception literature and match published methods to templates

---

## ChatGPT (Codex) + MCP

Design and run a study from **ChatGPT (Codex)**, **Claude Code**, or **Cursor** through the platform’s remote MCP:

1. Sign in at **[sp-survey.org/login](https://sp-survey.org/login)** (you land in Studio)
2. Open the classic editor, then toolbar **AI** → **AI & Integrations**
3. Follow the setup for your client (Codex / Claude Code / Cursor), then approve OAuth in your browser
4. Start a **new** agent chat and ask it to use `sp_survey`. By default the agent builds the whole study as one SP-Scheme page (`sp_scheme_spec`), imports it with its images (`sp_scheme_import`; a zip of up to 25 MB goes up with `sp_scheme_upload_url` and `curl`) and shows you the check
5. It publishes with `survey_publish` and gives you `links.participant`, the link to share (`links.studio` opens the project in Studio)
6. When data comes in, it downloads everything as one ZIP (`survey_download_url` and `curl`, owner only, up to 20,000 responses) and analyses the files directly; `README.txt` in the ZIP explains every file and column

Example prompt:

```text
Using the sp_survey MCP, build a study about <your topic description> as an SP-Scheme page
(start with sp_scheme_spec). Use the photos in <folder> as stimuli.
Import it, show me the check, then publish it and give me the participant link.
```

Later: `Using sp_survey, download the data of <study name> and analyse it.`

**Codex** (`~/.codex/config.toml`):

```toml
mcp_oauth_credentials_store = "keyring"

[mcp_servers.sp_survey]
url = "https://sp-survey.org/mcp"
auth = "oauth"
scopes = ["surveys:read", "surveys:write", "surveys:publish", "media:write", "results:read"]
```

```bash
codex mcp login sp_survey
```

**Claude Code:**

```bash
claude mcp add --transport http sp_survey "https://sp-survey.org/mcp" --scope user
# then /mcp → Authenticate
```

**Cursor** (`~/.cursor/mcp.json` or `.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "sp_survey": {
      "url": "https://sp-survey.org/mcp"
    }
  }
}
```

Then **Settings → Tools & MCP → Connect / Authenticate**.

MCP covers the SP-Scheme flow (spec, page import, publish, data download), project lifecycle, classic draft editing (`survey_apply_operations`), media upload / set–category tags, and results list/export/summary. Platform admins can also publish a project they own straight to the template library with `template_publish`; templates are created online, so no repository sync is needed (everyone else submits with `survey_save_as_template` for review). Full tool catalog and deploy notes: [`docs/agent-mcp.md`](./docs/agent-mcp.md) · agent workflow: [`AGENTS.md`](./AGENTS.md).

---

## Use

### Hosted (recommended)

Go to **[sp-survey.org](https://sp-survey.org)**, create an account, and start building. Cloud storage, auth, and live links are handled for you. Connect Codex / Claude Code / Cursor under **Admin → AI** as above.

### Self-host (open source)

Need a **login-free** admin panel and your own infrastructure? Use **[Sijie-Yang/SP-Survey](https://github.com/Sijie-Yang/SP-Survey)**:

| | Hosted ([sp-survey.org](https://sp-survey.org)) | Self-host ([SP-Survey](https://github.com/Sijie-Yang/SP-Survey)) |
|---|---|---|
| Login | Account required | **None** — open `/admin` directly |
| Media & responses | Managed for you | Your **Supabase** project |
| Participant survey | Share platform link | Deploy yourself (**Vercel** / static host) |

```bash
git clone https://github.com/Sijie-Yang/SP-Survey.git
cd SP-Survey
npm install && npm run dev
# Admin: http://localhost:3000/admin  (no login)
```

Setup overview: configure Supabase Storage → build survey → create `survey_responses` → deploy survey site to Vercel with the **anon** key. Full steps: **https://github.com/Sijie-Yang/SP-Survey**

For the multi-user platform's version management and reliable submission upgrade, apply the two Supabase migrations **before deploying the new frontend**. See [release workflow and migration order](docs/research-releases-2026-09-10.md). Existing projects keep live-on-save behavior until version management is enabled for that project.

---

## Cite

If SP-Survey helps your research, please cite the platform paper:

> Yang, S., Liang, X., Gu, Y., Quintana, M., Ito, K., Li, J., Torkko, J., Fan, Z., & Biljecki, F. (2026). SP-Survey: An open-source platform and template library for visual assessment of urban environments. *Environment and Planning B: Urban Analytics and City Science*. https://doi.org/10.1177/23998083261516170

```bibtex
@article{yang2026spsurvey,
  title   = {{SP-Survey}: An open-source platform and template library for visual assessment of urban environments},
  author  = {Yang, Sijie and Liang, Xiucheng and Gu, Youlong and Quintana, Matias and Ito, Koichi and Li, Jiatong and Torkko, Jussi and Fan, Zicheng and Biljecki, Filip},
  journal = {Environment and Planning B: Urban Analytics and City Science},
  year    = {2026},
  doi     = {10.1177/23998083261516170},
  url     = {https://doi.org/10.1177/23998083261516170}
}
```

---

## Contributing

Bug reports, research templates and code are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md); templates follow [docs/template-contributing.md](docs/template-contributing.md), releases [docs/RELEASING.md](docs/RELEASING.md), and the reasons behind the main design choices are in [docs/adr/](docs/adr/README.md). Changes for researchers are listed in [CHANGELOG.md](CHANGELOG.md).

---

## License

Code: [MIT](LICENSE). Documentation, survey templates and research data: [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). See [LICENSE](LICENSE). — Urban Analytics Lab, NUS
