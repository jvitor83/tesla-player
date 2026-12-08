import React, { useEffect, useState } from 'react';
import {
  Cloud,
  KeyRound,
  CheckCircle2,
  Circle,
  Copy,
  Check,
  Shield,
  LogIn,
  LogOut,
  RotateCcw,
  ExternalLink,
  BookOpen,
  AlertTriangle,
  Info,
  ZoomIn,
  X,
} from 'lucide-react';
import type { CloudConfig, GoogleUserProfile } from '../types/tesla';
import { YOUTUBE_READONLY_SCOPE } from '../services/youtubeApi';
import step01ProjectSvg from '../assets/google-cloud/step-01-project.svg?raw';
import step02EnableApiSvg from '../assets/google-cloud/step-02-enable-api.svg?raw';
import step03AuthPlatformSvg from '../assets/google-cloud/step-03-auth-platform.svg?raw';
import step04ScopesAudienceSvg from '../assets/google-cloud/step-04-scopes-audience.svg?raw';
import step05OauthClientSvg from '../assets/google-cloud/step-05-oauth-client.svg?raw';
import step06ApiKeySvg from '../assets/google-cloud/step-06-api-key.svg?raw';

const svgToDataUrl = (svg: string): string =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

const STEP_IMAGES = {
  step01: svgToDataUrl(step01ProjectSvg),
  step02: svgToDataUrl(step02EnableApiSvg),
  step03: svgToDataUrl(step03AuthPlatformSvg),
  step04: svgToDataUrl(step04ScopesAudienceSvg),
  step05: svgToDataUrl(step05OauthClientSvg),
  step06: svgToDataUrl(step06ApiKeySvg),
};

interface RoadmapAndCloudViewProps {
  cloudConfig: CloudConfig;
  userProfile: GoogleUserProfile | null;
  authStatusMessage: string | null;
  onSaveCloudConfig: (config: CloudConfig) => void;
  onTriggerGoogleLogin: () => void;
  onLogoutGoogle: () => void;
  onReturnToYoutube: () => void;
}

interface CloudGuideStep {
  id: string;
  number: string;
  shortLabel: string;
  title: string;
  optional?: boolean;
  menuPath: string;
  consoleUrl: string;
  consoleLabel: string;
  secondaryLink?: {
    url: string;
    label: string;
  };
  imageSrc: string;
  imageAlt: string;
  imageCaption: string;
  instructions: Array<{
    pin: string;
    text: React.ReactNode;
  }>;
  copyField?: {
    key: string;
    label: string;
    value: string;
  };
  callout?: {
    variant: 'info' | 'warning';
    title: string;
    body: React.ReactNode;
  };
}

export const RoadmapAndCloudView: React.FC<RoadmapAndCloudViewProps> = ({
  cloudConfig,
  userProfile,
  authStatusMessage,
  onSaveCloudConfig,
  onTriggerGoogleLogin,
  onLogoutGoogle,
  onReturnToYoutube,
}) => {
  const [clientId, setClientId] = useState(cloudConfig.googleClientId);
  const [apiKey, setApiKey] = useState(cloudConfig.youtubeApiKey);
  const [savedBanner, setSavedBanner] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [zoomedStep, setZoomedStep] = useState<CloudGuideStep | null>(null);

  const currentOrigin =
    typeof window !== 'undefined'
      ? window.location.origin
      : 'https://jvitor83.github.io';
  const youtubeReadonlyScope = YOUTUBE_READONLY_SCOPE.split(' ')[0];
  const isHttpsOrLocalhost =
    currentOrigin.startsWith('https://') ||
    currentOrigin.startsWith('http://localhost') ||
    currentOrigin.startsWith('http://127.0.0.1');

  useEffect(() => {
    if (!zoomedStep) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setZoomedStep(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [zoomedStep]);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveCloudConfig({
      googleClientId: clientId.trim(),
      youtubeApiKey: apiKey.trim(),
    });
    setSavedBanner(true);
    setTimeout(() => setSavedBanner(false), 3000);
  };

  const handleCopyText = (key: string, value: string) => {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(value).catch(() => undefined);
      setCopiedKey(key);
      setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 2500);
    }
  };

  const scrollToStep = (stepId: string) => {
    const el = document.getElementById(stepId);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const guideSteps: CloudGuideStep[] = [
    {
      id: 'gcloud-step-01',
      number: '01',
      shortLabel: 'Projeto',
      title: 'Criar (ou selecionar) um projeto no Google Cloud',
      menuPath: 'Topo do Console → Selecionar um projeto → Novo projeto',
      consoleUrl: 'https://console.cloud.google.com/projectcreate',
      consoleLabel: 'Abrir Novo Projeto',
      imageSrc: STEP_IMAGES.step01,
      imageAlt:
        'Tela do Google Cloud Console mostrando o seletor de projeto no topo e o formulário Novo projeto',
      imageCaption:
        'Tela "Novo projeto" no Google Cloud Console (não exige cartão de crédito)',
      instructions: [
        {
          pin: '1',
          text: (
            <>
              Acesse o Google Cloud Console com sua conta Google e clique em{' '}
              <strong>Selecionar um projeto</strong> na barra superior (ou abra
              direto pelo botão <em>Abrir Novo Projeto</em>).
            </>
          ),
        },
        {
          pin: '2',
          text: (
            <>
              Em <strong>Nome do projeto</strong>, digite um nome fácil de
              identificar — por exemplo, <code>Tesla Play Center</code>. Em{' '}
              <em>Local</em>, deixe <strong>Sem organização</strong>.
            </>
          ),
        },
        {
          pin: '3',
          text: (
            <>
              Clique no botão azul <strong>CRIAR</strong>. Assim que concluir,
              confira se o projeto <code>Tesla Play Center</code> ficou
              selecionado no topo da tela.
            </>
          ),
        },
      ],
    },
    {
      id: 'gcloud-step-02',
      number: '02',
      shortLabel: 'Ativar API',
      title: 'Ativar a YouTube Data API v3',
      menuPath: 'Menu ☰ → APIs e serviços → Biblioteca → YouTube Data API v3',
      consoleUrl:
        'https://console.cloud.google.com/apis/library/youtube.googleapis.com',
      consoleLabel: 'Abrir YouTube Data API v3',
      imageSrc: STEP_IMAGES.step02,
      imageAlt:
        'Tela da Biblioteca de APIs do Google Cloud mostrando a página da YouTube Data API v3 e o botão Ativar',
      imageCaption:
        'Tela "APIs e serviços → Biblioteca → YouTube Data API v3"',
      instructions: [
        {
          pin: '1',
          text: (
            <>
              No menu lateral esquerdo, acesse{' '}
              <strong>APIs e serviços → Biblioteca</strong>.
            </>
          ),
        },
        {
          pin: '2',
          text: (
            <>
              Na caixa de pesquisa, digite <code>YouTube Data API v3</code> e
              clique no resultado oficial do Google (ícone vermelho do YouTube).
            </>
          ),
        },
        {
          pin: '3',
          text: (
            <>
              Clique no botão azul <strong>ATIVAR</strong> e aguarde alguns
              segundos até a página mudar para <em>Gerenciar</em>.
            </>
          ),
        },
      ],
      callout: {
        variant: 'info',
        title: 'Uso gratuito',
        body: (
          <>
            A YouTube Data API v3 possui cota gratuita de{' '}
            <strong>10.000 unidades/dia</strong>, mais do que suficiente para
            uso diário no veículo sem nenhum custo.
          </>
        ),
      },
    },
    {
      id: 'gcloud-step-03',
      number: '03',
      shortLabel: 'Tela OAuth',
      title: 'Configurar a Plataforma de Autenticação (Tela de Permissão OAuth)',
      menuPath:
        'Menu ☰ → Plataforma de autenticação do Google → Visão geral → Começar',
      consoleUrl: 'https://console.cloud.google.com/auth/overview',
      consoleLabel: 'Abrir Plataforma de Auth',
      imageSrc: STEP_IMAGES.step03,
      imageAlt:
        'Tela Plataforma de autenticação do Google mostrando as 4 etapas iniciais com Público-alvo Externo selecionado',
      imageCaption:
        'Assistente inicial em "Plataforma de autenticação do Google" (antiga Tela de permissão OAuth)',
      instructions: [
        {
          pin: '1',
          text: (
            <>
              No menu lateral, abra{' '}
              <strong>Plataforma de autenticação do Google</strong> (ou{' '}
              <em>APIs e serviços → Tela de permissão OAuth</em>, que
              redireciona para o mesmo lugar) e clique em <strong>Começar</strong>.
            </>
          ),
        },
        {
          pin: '2',
          text: (
            <>
              Em <strong>Informações do app</strong>, preencha o nome (ex.:{' '}
              <code>Tesla Play Center</code>) e escolha seu e-mail de suporte.
              Na etapa <strong>Público-alvo</strong>, selecione{' '}
              <strong>Externo (External)</strong> — obrigatório para contas
              pessoais <code>@gmail.com</code>.
            </>
          ),
        },
        {
          pin: '3',
          text: (
            <>
              Informe seu e-mail em <strong>Informações de contato</strong>,
              marque a caixa de concordância com a política do Google e clique
              em <strong>CRIAR</strong>.
            </>
          ),
        },
      ],
    },
    {
      id: 'gcloud-step-04',
      number: '04',
      shortLabel: 'Escopos e Testes',
      title: 'Adicionar Escopo de Leitura e Usuários de Teste',
      menuPath:
        'Plataforma de autenticação → Acesso a dados  &  Público-alvo',
      consoleUrl: 'https://console.cloud.google.com/auth/scopes',
      consoleLabel: 'Abrir Acesso a Dados',
      secondaryLink: {
        url: 'https://console.cloud.google.com/auth/audience',
        label: 'Abrir Público-alvo',
      },
      imageSrc: STEP_IMAGES.step04,
      imageAlt:
        'Telas Acesso a dados (escopo youtube.readonly) e Público-alvo (Usuários de teste) na Plataforma de autenticação do Google',
      imageCaption:
        'Esquerda: escopo youtube.readonly em "Acesso a dados" • Direita: e-mails liberados em "Público-alvo"',
      instructions: [
        {
          pin: '1',
          text: (
            <>
              Em <strong>Acesso a dados (Data Access)</strong>, clique em{' '}
              <strong>Adicionar ou remover escopos</strong>. Pesquise ou cole
              manualmente o escopo <code>{youtubeReadonlyScope}</code> e marque
              também <code>userinfo.profile</code> e <code>userinfo.email</code>.
            </>
          ),
        },
        {
          pin: '2',
          text: (
            <>
              Clique em <strong>Atualizar</strong> no painel lateral e depois no
              botão azul <strong>SALVAR</strong> no rodapé da tela.
            </>
          ),
        },
        {
          pin: '3',
          text: (
            <>
              Agora abra <strong>Público-alvo (Audience)</strong> no menu
              esquerdo, role até <strong>Usuários de teste (Test users)</strong>,
              clique em <strong>+ ADICIONAR USUÁRIOS</strong>, informe o(s)
              e-mail(s) Gmail que você usará no carro e salve.
            </>
          ),
        },
      ],
      copyField: {
        key: 'scope',
        label: 'Escopo necessário da YouTube Data API v3:',
        value: youtubeReadonlyScope,
      },
      callout: {
        variant: 'warning',
        title: 'Importante — evita o erro "403: access_denied"',
        body: (
          <>
            Enquanto o aplicativo permanecer com status{' '}
            <strong>Em teste (Testing)</strong> — o ideal para uso pessoal, pois
            dispensa verificação formal do Google — <strong>apenas</strong> as
            contas cadastradas em <em>Usuários de teste</em> conseguem fazer
            login. Adicione todas as contas Google que desejar alternar no
            Tesla.
          </>
        ),
      },
    },
    {
      id: 'gcloud-step-05',
      number: '05',
      shortLabel: 'Cliente Web',
      title: 'Criar o ID do Cliente OAuth 2.0 (Aplicativo da Web)',
      menuPath:
        'Plataforma de autenticação → Clientes → + Criar cliente',
      consoleUrl: 'https://console.cloud.google.com/auth/clients/create',
      consoleLabel: 'Abrir Criar Cliente OAuth',
      imageSrc: STEP_IMAGES.step05,
      imageAlt:
        'Tela Criar ID do cliente OAuth mostrando Aplicativo da Web, Origens JavaScript autorizadas e modal com o Client ID gerado',
      imageCaption:
        'Tela "Clientes → Criar ID do cliente OAuth" e janela com o Client ID gerado',
      instructions: [
        {
          pin: '1',
          text: (
            <>
              Acesse <strong>Clientes → + Criar cliente</strong> (ou{' '}
              <em>APIs e serviços → Credenciais → + Criar credenciais → ID do cliente OAuth</em>)
              e em <strong>Tipo de aplicativo</strong> escolha{' '}
              <strong>Aplicativo da Web</strong>.
            </>
          ),
        },
        {
          pin: '2',
          text: (
            <>
              Dê um nome (ex.: <code>Tesla Play Center Web</code>). Em{' '}
              <strong>Origens JavaScript autorizadas</strong>, clique em{' '}
              <strong>+ ADICIONAR URI</strong> e cole exatamente a origem abaixo
              (<strong>sem barra</strong> <code>/</code> no final). Deixe{' '}
              <em>URIs de redirecionamento autorizados</em> em branco.
            </>
          ),
        },
        {
          pin: '3',
          text: (
            <>
              Clique no botão azul <strong>CRIAR</strong>.
            </>
          ),
        },
        {
          pin: '4',
          text: (
            <>
              Na janela <strong>Cliente OAuth criado</strong>, copie o valor de{' '}
              <strong>Seu ID do cliente</strong> (termina em{' '}
              <code>.apps.googleusercontent.com</code>), cole no campo{' '}
              <strong>Google OAuth 2.0 Client ID</strong> à esquerda e clique em{' '}
              <strong>Salvar Credenciais no Veículo</strong>. (Não precisa
              copiar a <em>Chave secreta do cliente</em>.)
            </>
          ),
        },
      ],
      copyField: {
        key: 'step5-origin',
        label: 'Valor exato para "Origens JavaScript autorizadas":',
        value: currentOrigin,
      },
      callout: {
        variant: 'info',
        title: 'Atenção à URL exata',
        body: (
          <>
            Coloque apenas protocolo + domínio (ex.:{' '}
            <code>{currentOrigin}</code>), sem caminho <code>/tesla-player</code>{' '}
            e sem barra final. Caso acesse o app por outro endereço HTTPS no
            futuro, basta adicionar outra URI nessa mesma lista.
          </>
        ),
      },
    },
    {
      id: 'gcloud-step-06',
      number: '06',
      shortLabel: 'Chave API',
      title: 'Criar Chave de API (Opcional) e Testar Login',
      optional: true,
      menuPath: 'Menu ☰ → APIs e serviços → Credenciais → + Criar credenciais',
      consoleUrl: 'https://console.cloud.google.com/apis/credentials',
      consoleLabel: 'Abrir Credenciais',
      imageSrc: STEP_IMAGES.step06,
      imageAlt:
        'Tela Credenciais do Google Cloud mostrando o menu + Criar credenciais, Chave de API e o modal com a chave gerada',
      imageCaption:
        'Tela "APIs e serviços → Credenciais → + Criar credenciais → Chave de API"',
      instructions: [
        {
          pin: '1',
          text: (
            <>
              Esta etapa é <strong>opcional</strong>: serve apenas para buscar
              vídeos públicos ou importar playlists por ID antes de estar logado
              com sua conta Google. Se quiser ativá-la, abra{' '}
              <strong>APIs e serviços → Credenciais</strong> e clique em{' '}
              <strong>+ CRIAR CREDENCIAIS</strong> no topo.
            </>
          ),
        },
        {
          pin: '2',
          text: (
            <>
              No menu suspenso, selecione <strong>Chave de API</strong>.
            </>
          ),
        },
        {
          pin: '3',
          text: (
            <>
              Copie a chave gerada (começa com <code>AIzaSy...</code>) e cole no
              campo <strong>YouTube Data API v3 Key</strong> à esquerda. Por
              segurança, clique em <em>Editar chave de API</em> no Google Cloud
              e restrinja-a apenas à <strong>YouTube Data API v3</strong> e ao
              site <code>{currentOrigin}/*</code>.
            </>
          ),
        },
      ],
      callout: {
        variant: 'info',
        title: 'Finalização no Tesla Play Center',
        body: (
          <>
            Com o <strong>Client ID</strong> salvo no painel à esquerda, clique
            em <strong>Autenticar com Google OAuth 2.0</strong>. Na tela do
            Google, se aparecer aviso de "app não verificado" (normal em modo
            teste), toque em <em>Avançado → Acessar (não seguro)</em> e confirme
            a permissão de leitura do YouTube.
          </>
        ),
      },
    },
  ];

  const hasClientId = Boolean(clientId.trim());
  const isAuthenticated = Boolean(userProfile);

  return (
    <section
      id="roadmap-and-cloud-view"
      className="roadmap-view"
      aria-label="Configuração Google Cloud OAuth 2.0"
    >
      <div className="roadmap-view__header">
        <div>
          <span className="section-eyebrow">CONFIGURAÇÃO &amp; CREDENCIAIS</span>
          <h1>Configuração Google Cloud OAuth 2.0</h1>
          <p>
            Configure suas credenciais da YouTube Data API v3 seguindo o passo a
            passo ilustrado ao lado para sincronizar suas playlists, inscrições
            e vídeos com Gostei.
          </p>
        </div>

        <button
          id="btn-roadmap-return-youtube"
          type="button"
          className="tesla-btn tesla-btn--primary"
          onClick={onReturnToYoutube}
        >
          <span>Ir para o Player YouTube</span>
        </button>
      </div>

      <div className="roadmap-view__columns">
        {/* Left Column: Cloud Credentials Form Card (sticky on desktop) */}
        <div className="cloud-config-card">
          <div className="cloud-config-card__header">
            <Cloud size={24} className="text-accent-blue" />
            <div>
              <h2>Credenciais Google Cloud Console</h2>
              <span>
                Armazenadas localmente no navegador do veículo (localStorage) ou
                via <code>.env</code>
              </span>
            </div>
          </div>

          <form onSubmit={handleSave} className="cloud-config-form">
            <div className="form-group">
              <label htmlFor="input-google-client-id">
                <KeyRound size={16} />
                <span>Google OAuth 2.0 Client ID (Web Application)</span>
              </label>
              <input
                id="input-google-client-id"
                type="text"
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                placeholder="Ex: 1234567890-abcdefg.apps.googleusercontent.com"
                className="tesla-input"
              />
              <small>
                Necessário para login Google Identity Services com escopo{' '}
                <code>{youtubeReadonlyScope}</code>
              </small>
            </div>

            <div className="form-group">
              <label htmlFor="input-youtube-api-key">
                <Shield size={16} />
                <span>
                  YouTube Data API v3 Key (Opcional para busca pública sem
                  login)
                </span>
              </label>
              <input
                id="input-youtube-api-key"
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="Ex: AIzaSyD..."
                className="tesla-input"
              />
              <small>
                Permite buscas diretas em <code>search.list</code> e{' '}
                <code>playlistItems.list</code> mesmo antes do login OAuth.
              </small>
            </div>

            <div className="origin-helper-box">
              <div>
                <strong>Origem JavaScript Autorizada (OAuth 2.0):</strong>
                <code>{currentOrigin}</code>
              </div>
              <button
                id="btn-copy-oauth-origin"
                type="button"
                className="touch-pill-btn"
                onClick={() => handleCopyText('origin', currentOrigin)}
              >
                {copiedKey === 'origin' ? (
                  <Check size={16} />
                ) : (
                  <Copy size={16} />
                )}
                <span>
                  {copiedKey === 'origin' ? 'Copiado!' : 'Copiar Origem'}
                </span>
              </button>
            </div>

            <div className="cloud-config-form__actions">
              <button
                id="btn-save-cloud-config"
                type="submit"
                className="tesla-btn tesla-btn--primary"
              >
                <CheckCircle2 size={20} />
                <span>Salvar Credenciais no Veículo</span>
              </button>

              {userProfile ? (
                <button
                  id="btn-cloud-logout"
                  type="button"
                  className="tesla-btn tesla-btn--danger"
                  onClick={onLogoutGoogle}
                >
                  <LogOut size={20} />
                  <span>Desconectar ({userProfile.name})</span>
                </button>
              ) : (
                <button
                  id="btn-cloud-test-oauth"
                  type="button"
                  className="tesla-btn tesla-btn--secondary"
                  onClick={onTriggerGoogleLogin}
                >
                  <LogIn size={20} />
                  <span>Autenticar com Google OAuth 2.0</span>
                </button>
              )}

              <button
                id="btn-reset-cloud-config"
                type="button"
                className="touch-pill-btn"
                onClick={() => {
                  setClientId('');
                  setApiKey('');
                  onSaveCloudConfig({ googleClientId: '', youtubeApiKey: '' });
                }}
              >
                <RotateCcw size={16} />
                <span>Limpar</span>
              </button>
            </div>

            {savedBanner && (
              <div
                className="config-toast config-toast--success"
                role="status"
              >
                Credenciais salvas com sucesso! O módulo YouTube já está pronto
                para utilizá-las.
              </div>
            )}

            {authStatusMessage && (
              <div className="config-toast" role="status">
                {authStatusMessage}
              </div>
            )}
          </form>

          {/* Compact Live Configuration Checklist */}
          <div className="cloud-checklist">
            <h3>Status da Configuração</h3>
            <ul>
              <li
                className={
                  isHttpsOrLocalhost
                    ? 'cloud-checklist__item--done'
                    : 'cloud-checklist__item--pending'
                }
              >
                {isHttpsOrLocalhost ? (
                  <CheckCircle2 size={15} className="text-accent-green" />
                ) : (
                  <Circle size={15} />
                )}
                <span>
                  Origem compatível com OAuth (<code>{currentOrigin}</code>)
                </span>
              </li>
              <li
                className={
                  hasClientId
                    ? 'cloud-checklist__item--done'
                    : 'cloud-checklist__item--pending'
                }
              >
                {hasClientId ? (
                  <CheckCircle2 size={15} className="text-accent-green" />
                ) : (
                  <Circle size={15} />
                )}
                <span>
                  {hasClientId
                    ? 'Google OAuth 2.0 Client ID preenchido'
                    : 'Aguardando Google OAuth 2.0 Client ID (Passo 05)'}
                </span>
              </li>
              <li
                className={
                  isAuthenticated
                    ? 'cloud-checklist__item--done'
                    : 'cloud-checklist__item--pending'
                }
              >
                {isAuthenticated ? (
                  <CheckCircle2 size={15} className="text-accent-green" />
                ) : (
                  <Circle size={15} />
                )}
                <span>
                  {userProfile
                    ? `Conectado como ${userProfile.name}`
                    : 'Aguardando autenticação da conta Google'}
                </span>
              </li>
            </ul>
          </div>
        </div>

        {/* Right Column: Detailed Illustrated Step-by-Step Google Cloud Console Guide */}
        <div className="cloud-guide-card" aria-label="Passo a passo detalhado no Google Cloud Console">
          <div className="cloud-guide-card__header">
            <BookOpen size={22} className="text-accent-blue" />
            <div>
              <h2>Passo a Passo Detalhado no Google Cloud Console</h2>
              <span>
                Siga as 6 etapas abaixo na ordem. Toque em qualquer imagem para
                ampliar a tela de referência.
              </span>
            </div>
          </div>

          {/* Step Quick Jump Pills */}
          <nav
            className="cloud-guide-nav"
            aria-label="Atalhos das etapas do guia Google Cloud"
          >
            {guideSteps.map((step) => (
              <button
                key={step.id}
                type="button"
                className="cloud-guide-nav__pill"
                onClick={() => scrollToStep(step.id)}
              >
                <span className="cloud-guide-nav__num">{step.number}</span>
                <span>{step.shortLabel}</span>
              </button>
            ))}
          </nav>

          {/* Detailed Illustrated Steps */}
          <div className="cloud-guide-steps">
            {guideSteps.map((step) => (
              <article
                key={step.id}
                id={step.id}
                className="cloud-guide-step"
              >
                <div className="cloud-guide-step__header">
                  <div className="cloud-guide-step__heading">
                    <span className="cloud-guide-step__num">{step.number}</span>
                    <div>
                      <div className="cloud-guide-step__title-row">
                        <h3>{step.title}</h3>
                        <span
                          className={`cloud-guide-step__tag ${
                            step.optional
                              ? 'cloud-guide-step__tag--optional'
                              : ''
                          }`}
                        >
                          {step.optional ? 'Opcional' : 'Obrigatório'}
                        </span>
                      </div>
                      <span className="cloud-guide-step__path">
                        {step.menuPath}
                      </span>
                    </div>
                  </div>

                  <div className="cloud-guide-step__links">
                    <a
                      href={step.consoleUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="touch-pill-btn cloud-guide-step__link"
                    >
                      <span>{step.consoleLabel}</span>
                      <ExternalLink size={13} />
                    </a>
                    {step.secondaryLink && (
                      <a
                        href={step.secondaryLink.url}
                        target="_blank"
                        rel="noreferrer"
                        className="touch-pill-btn cloud-guide-step__link"
                      >
                        <span>{step.secondaryLink.label}</span>
                        <ExternalLink size={13} />
                      </a>
                    )}
                  </div>
                </div>

                {/* Screen Reference Image (click to enlarge) */}
                <figure className="cloud-guide-step__figure">
                  <button
                    type="button"
                    className="cloud-guide-step__image-btn"
                    onClick={() => setZoomedStep(step)}
                    aria-label={`Ampliar imagem da etapa ${step.number}: ${step.title}`}
                  >
                    <img
                      src={step.imageSrc}
                      alt={step.imageAlt}
                      className="cloud-guide-step__image"
                    />
                    <span className="cloud-guide-step__zoom-pill">
                      <ZoomIn size={13} />
                      <span>Ampliar tela</span>
                    </span>
                  </button>
                  <figcaption>{step.imageCaption}</figcaption>
                </figure>

                {/* Numbered sub-steps matching red pins in the image */}
                <ol className="cloud-guide-step__list">
                  {step.instructions.map((item) => (
                    <li key={item.pin}>
                      <span
                        className="cloud-guide-step__pin"
                        aria-hidden="true"
                      >
                        {item.pin}
                      </span>
                      <div className="cloud-guide-step__text">{item.text}</div>
                    </li>
                  ))}
                </ol>

                {/* Optional inline 1-click copy field */}
                {step.copyField && (
                  <div className="cloud-guide-step__copy-box">
                    <div>
                      <strong>{step.copyField.label}</strong>
                      <code>{step.copyField.value}</code>
                    </div>
                    <button
                      type="button"
                      className="touch-pill-btn"
                      onClick={() =>
                        handleCopyText(
                          step.copyField!.key,
                          step.copyField!.value
                        )
                      }
                    >
                      {copiedKey === step.copyField.key ? (
                        <Check size={15} />
                      ) : (
                        <Copy size={15} />
                      )}
                      <span>
                        {copiedKey === step.copyField.key
                          ? 'Copiado!'
                          : 'Copiar'}
                      </span>
                    </button>
                  </div>
                )}

                {/* Optional tip or warning callout */}
                {step.callout && (
                  <div
                    className={`cloud-guide-callout cloud-guide-callout--${step.callout.variant}`}
                  >
                    {step.callout.variant === 'warning' ? (
                      <AlertTriangle size={16} />
                    ) : (
                      <Info size={16} />
                    )}
                    <div>
                      <strong>{step.callout.title}</strong>
                      <p>{step.callout.body}</p>
                    </div>
                  </div>
                )}
              </article>
            ))}
          </div>
        </div>
      </div>

      {/* Fullscreen Image Lightbox Modal */}
      {zoomedStep && (
        <div
          className="cloud-guide-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={`Tela ampliada — Passo ${zoomedStep.number}: ${zoomedStep.title}`}
          onClick={(e) => {
            if (e.target === e.currentTarget) setZoomedStep(null);
          }}
        >
          <div className="cloud-guide-lightbox__card">
            <div className="cloud-guide-lightbox__header">
              <div>
                <strong>
                  Passo {zoomedStep.number}: {zoomedStep.title}
                </strong>
                <span>{zoomedStep.menuPath}</span>
              </div>
              <button
                type="button"
                className="cf-modal-close-btn"
                onClick={() => setZoomedStep(null)}
                aria-label="Fechar visualização ampliada"
              >
                <X size={16} />
              </button>
            </div>
            <img
              src={zoomedStep.imageSrc}
              alt={zoomedStep.imageAlt}
              className="cloud-guide-lightbox__img"
            />
          </div>
        </div>
      )}
    </section>
  );
};
