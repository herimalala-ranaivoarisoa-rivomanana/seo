# SPEC.md — SEO INTELLIGENCE PLATFORM (SaaS Multi-Tenant)

## 1. VISION & OBJECTIF PRODUIT
Construire une plateforme SaaS multi-tenant complète d'intelligence, d'analyse et d'automatisation SEO pour les sites E-commerce et SaaS.
Le produit doit combiner :
- Moteur d'audit SEO technique et crawler haute performance.
- Recherche de mots-clés, analyse concurrentielle et stratégie de contenu.
- Analyse des données structurées, entités, AEO et visibilité dans les moteurs génératifs (GEO).
- Pipelines d'ingestion de données (Google Search Console, GA4).
- Agents IA spécialisés, serveurs MCP et moteur de workflows avec validation humaine (Human-in-the-loop).
- **Orientation utilisateur :** Chaque anomalie ou recommandation affichée dans l'interface doit inclure une explication claire du problème, la preuve technique et la solution proposée pour guider l'utilisateur final.

---

## 2. RÈGLES D'INGÉNIERIE NON NÉGOCIABLES
- **TypeScript strict** partout (Frontend et Backend).
- **Architecture modulaire & SOLID :** Séparation stricte entre contrôleurs HTTP, services métier, adaptateurs externes et workers.
- **Zéro fonctionnalité fictive :** Interdiction absolue de laisser des boutons sans action, des données codées en dur présentées comme réelles ou des fonctions `TODO` marquées terminées. Si une intégration externe n'est pas configurée, prévoir un état explicite ou un mode démo clairement identifié.
- **Sécurité & Isolation :** Isolation multi-tenant stricte par `organizationId` côté serveur et base de données. Chiffrement des credentials API au repos. Protection SSRF obligatoire sur le crawler.
- **Traitement asynchrone :** Toute tâche longue (crawl, synchronisation API, exécution d'agent/workflow) passe par Redis + BullMQ avec gestion de l'idempotence, retry/backoff et dead-letter queue.

---

## 3. STACK TECHNIQUE & INFRASTRUCTURE
- **Frontend :** Next.js (App Router), React, TypeScript strict, Tailwind CSS, shadcn/ui, TanStack Query, React Hook Form, Zod, Recharts. Privilégier les Server Components.
- **Backend :** NestJS, TypeScript strict, API REST versionnée (`/api/v1`), Swagger/OpenAPI, validation DTO, Guards RBAC, filtre global d'exceptions, logs structurés.
- **Base de données & Queues :** PostgreSQL, Prisma ORM, Redis, BullMQ.
- **Infrastructure :** Monorepo documenté, Docker & Docker Compose (PostgreSQL, Redis, MinIO/S3, Backend, Frontend, Workers), health checks, environnements (dev, test, staging, prod).

---

## 4. MODÈLE DE DONNÉES (ENTITÉS PRISMA)
Définir les relations, clés étrangères, index, contraintes d'unicité, timestamps et isolation `organizationId` pour :
- **Core & Multi-tenancy :** `User`, `Organization`, `OrganizationMember`, `Role`, `Permission`, `Subscription`, `AuditLog`, `Notification`, `Report`.
- **Projets & Crawl :** `Project`, `Website`, `WebsitePage`, `CrawlSession`, `CrawlResult`, `SeoIssue`, `SeoAudit`.
- **SEO & Contenu :** `Keyword`, `KeywordGroup`, `KeywordRanking`, `Competitor`, `Backlink`, `ContentAnalysis`, `StructuredDataAnalysis`.
- **Analytics & GEO :** `SearchPerformance`, `SearchQuery`, `SearchPage`, `AiVisibilityCheck`, `AiVisibilityResult`.
- **Intégrations & IA :** `Integration`, `ApiCredential`, `Workflow`, `WorkflowExecution`, `Agent`, `AgentExecution`, `Recommendation`, `RecommendationAction`.

---

## 5. MODULES MÉTIERS & FONCTIONNALITÉS UTILISATEUR

### Module 1 : SEO Fundamentals (Expérience Utilisateur)
- **Visualiseur de crawl :** Arborescence interactive des URLs découvertes, profondeur, liens internes et redirections.
- **Analyseur d'indexabilité :** Statut indexable/noindex, balises meta robots, X-Robots-Tag, canonicals, pages orphelines, comparaison HTML brut vs DOM rendu.
- **Gestionnaire de mots-clés :** Création, groupement thématique, classification d'intention (informationnelle, navigationnelle, commerciale, transactionnelle) et association aux pages cibles.

### Module 2 : Technical SEO & Crawler
- **Crawler web :** Respect de `robots.txt` et sitemaps XML, contrôle de concurrence, rate limiting, timeout, retry/backoff, déduplication d'URLs, pause/reprise, option Playwright pour le rendu JS, protection SSRF stricte.
- **Moteur d'audit :**
  - *On-page :* Titles/Meta descriptions (absents, longueur), hiérarchie H1-H6, contenu faible, images sans ALT, maillage interne.
  - *Technique :* Codes HTTP 4xx/5xx, chaînes/boucles de redirections, canonicals, HTTPS, doublons, pagination.
  - *Performance :* Core Web Vitals (LCP, INP, CLS) via PageSpeed Insights API / Lighthouse (distinguer lab vs terrain CrUX).
- **Analyseur Schema.org :** Parsing JSON-LD, Microdata, RDFa (Product, Offer, Review, Article, FAQPage, Organization, BreadcrumbList, etc.) et vérification d'éligibilité aux résultats enrichis.
- **Dashboard Technique :** Score interne, répartition par gravité (Critical, High, Medium, Low, Info). Chaque `SeoIssue` stocke : URL, type, gravité, description, preuve technique, explication pédagogique pour l'utilisateur, solution proposée et statut.

### Module 3 : E-commerce & SaaS SEO
- **E-commerce :** Audit spécifique par type de page (Catégorie, Produit, Marque, Filtres/Facettes), gestion des variantes, ruptures de stock, paramètres d'URL et optimisation des fiches produits.
- **Intégrations CMS :** Connecteurs OAuth/API pour **Shopify** et **WordPress** (import produits/pages, analyse, mise à jour contrôlée des métadonnées après approbation humaine).
- **SaaS SEO :** Cartographie `Mot-clé -> Intention -> Page cible -> Objectif de conversion` sur les pages Features, Solutions, Pricing, Comparatifs et Alternatives. Détection de cannibalisation et pages manquantes.
- **Stratégie, Concurrence & Backlinks :** Clusters thématiques, calendrier éditorial, briefs, analyse de structure concurrente et import/suivi de backlinks.

### Module 4 : AEO, GEO & Entity SEO
- **AEO (Answer Engine Optimization) :** Analyse de la clarté des réponses, structure Q&A, définitions, listes, tableaux et sources.
- **GEO (Generative Engine Optimization) :** Suivi de visibilité de marque et citations sur les moteurs IA via API autorisées (Perplexity, Gemini, ChatGPT Search, etc.). Comparaison avec les concurrents dans le temps.
- **Entity SEO :** Registre des entités (Marque, Produit, Logiciel, Organisation), détection dans les contenus, cohérence et graphe de connaissances interne.

### Module 5 : SEO Data Engineering
- **Connecteurs Google :** Intégration OAuth **Google Search Console** (requêtes, pages, clics, impressions, CTR, position, synchronisation incrémentale) et **Google Analytics 4** (sessions, landing pages, conversions, revenus).
- **Détection d'anomalies :** Règles statistiques explicables alertant sur les chutes de trafic, CTR, positions ou hausse d'erreurs.
- **Reporting :** Génération de rapports quotidiens/hebdomadaires/mensuels exportables en **Dashboard, PDF, CSV et XLSX**.

### Module 6 : AI SEO Automation & MCP
- **Couche d'abstraction LLM :** Interface agnostique permettant de router vers OpenRouter (ex: Nemotron, Muse), Claude API ou tout autre fournisseur compatible OpenAI sans modifier la logique métier. Protection contre l'injection de prompt via les pages crawlées.
- **7 Agents spécialisés :** `Technical SEO Agent`, `Keyword Research Agent`, `Content SEO Agent`, `Competitor Analysis Agent`, `E-commerce SEO Agent`, `GEO Agent`, `SEO Strategy Agent`.
- **Serveurs MCP internes :** Outils sécurisés avec schémas d'entrée/sortie Zod stricts pour le Crawler, GSC, Keywords, CMS et Analytics.
- **Moteur de Workflows & Human-in-the-loop :** Orchestration d'étapes avec conditions, reprise sur erreur et validation humaine obligatoire (aperçu avant/après, historique, rollback) avant toute modification sur un CMS externe.

### Module 7 : Plateforme SaaS Unifiée
- **Auth & RBAC :** Inscription, connexion, sessions sécurisées, OAuth, rôles (`Owner`, `Admin`, `SEO Manager`, `Analyst`, `Viewer`).
- **Navigation principale :** Dashboard, Projets/Sites (Overview, Technical Audit, Crawling, Keywords, Competitors, Backlinks, Content, E-commerce, SaaS, Structured Data, AI Visibility, Performance), AI & Automation (Agents, MCP Tools, Workflows, History), Analytics (GSC, Trafic, Conversions, Reports), Recommendation Center, Integrations, Settings (Profil, Organisation, Membres, Permissions, API Credentials, Billing).
- **Recommendation Center :** File centrale des actions proposées avec impact estimé, effort, priorité et workflow d'approbation.
- **Billing extensible :** Gestion des plans (`Free`, `Starter`, `Professional`, `Agency`) et quotas d'usage (sites, pages crawlées, requêtes IA).

---

## 6. STRATÉGIE DE TESTS & DOCUMENTATION TECHNIQUE
- **Tests obligatoires :**
  - *Unitaires :* Calculs SEO, règles d'audit, détection d'anomalies, permissions RBAC.
  - *Intégration :* Prisma/PostgreSQL, Redis/BullMQ, outils MCP, adaptateurs API simulés.
  - *E2E (Playwright) :* Parcours inscription, création d'organisation, ajout de site, lancement de crawl, approbation d'une recommandation.
  - *Sécurité & Résilience :* Isolation multi-tenant, blocage SSRF, retry/idempotence sur panne Redis/API.
- **Documentation technique minimale (sans cours théoriques) :** Maintenir uniquement un `README.md` d'installation/déploiement, les ADR (Architecture Decision Records) et la documentation Swagger/OpenAPI des endpoints.

---

## 7. PLAN D'EXÉCUTION PAR PHASES (ORDRE STRICT)
1. **Phase 0 — Analyse & Architecture :** Produire l'architecture globale, le diagramme C4, le schéma Prisma complet, les contrats API, l'arborescence du monorepo et les ADR. **Attendre validation avant de coder.**
2. **Phase 1 — Fondations :** Monorepo, Docker Compose, Next.js, NestJS, Prisma, Redis/BullMQ, Auth, Multi-tenancy RBAC, CI/Tests de base.
3. **Phase 2 — Module 1 :** Visualiseur de crawl, analyseur d'indexation et gestionnaire de mots-clés.
4. **Phase 3 — Module 2 :** Crawler anti-SSRF, moteur d'audit technique, Core Web Vitals, Schema.org et Dashboard technique.
5. **Phase 4 — Module 3 :** Outils E-commerce/SaaS SEO, connecteurs Shopify/WordPress, stratégie de contenu, concurrence et backlinks.
6. **Phase 5 — Module 4 :** Analyseurs AEO, suivi de visibilité GEO et registre d'entités.
7. **Phase 6 — Module 5 :** Connecteurs GSC/GA4, pipelines BullMQ, détection d'anomalies et exports de rapports.
8. **Phase 7 — Module 6 :** Abstraction LLM, 7 agents spécialisés, serveurs MCP, moteur de workflows et validation Human-in-the-loop.
9. **Phase 8 — Module 7 :** Unification de l'interface, Recommendation Center, notifications et architecture Billing/Quotas.
10. **Phase 9 — Stabilisation & Production :** Tests complets (E2E, sécurité, résilience), optimisation et configuration de déploiement.
