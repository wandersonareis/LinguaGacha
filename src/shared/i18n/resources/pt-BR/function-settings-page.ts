import { zh_cn_function_settings_page } from "../zh-CN/function-settings-page";
import type { LocaleMessageSchema } from "../../types";

export const pt_br_function_settings_page = {
  title: "Configurações de funções",
  fields: {
    preceding_lines_threshold: {
      title: "Entradas de contexto anterior",
      description:
        "Define o número de entradas de texto anteriores incluídas como contexto em cada tarefa. Isso aumenta o consumo de tokens. Desativado por padrão.",
    },
    following_lines_threshold: {
      title: "Entradas de contexto posterior",
      description:
        "Define o número de entradas de texto posteriores incluídas como contexto em cada tarefa. Isso aumenta o consumo de tokens. Desativado por padrão.",
    },
    request_timeout: {
      title: "Tempo limite de requisição",
      description:
        "Tempo máximo de espera por uma resposta do modelo, em segundos. A tarefa falha se nenhuma resposta for recebida a tempo.",
    },
    project_backup_interval_hours: {
      title: "Intervalo do backup do usuário (horas)",
      description:
        "Com o app aberto, salva um .lg completo na pasta de backup a cada N horas. É o último recurso e não tem limpeza automática; com o app fechado, espera a próxima abertura.",
    },
    project_backup_directory: {
      title: "Pasta de backup do usuário",
      description:
        "Cada projeto pode definir a própria pasta; vazio ou indisponível usa o padrão do app, e um padrão vazio usa a pasta do .lg. Apenas o .lg completo é copiado; nada de userdata, skills ou workspace.",
      choose: "Escolher pasta",
    },
    project_snapshot_limit: {
      title: "Snapshots automáticos do projeto",
      description:
        "Salva automaticamente um snapshot do projeto antes de edições do Agent, scripts, tradução em lote ou migrações, permitindo recuperar as traduções após um erro catastrófico de script. 0 desativa.",
    },
    project_save_mode: {
      title: "Local de salvamento do projeto",
      description: "Define o local de salvamento dos arquivos de projeto ao criar um novo projeto",
      options: {
        manual: "Escolher a cada vez",
        fixed: "Pasta fixa",
        source: "Junto aos arquivos de origem",
      },
    },
    translation_save_mode: {
      title: "Local de exportação das traduções",
      description:
        "Define onde o projeto atual exporta as traduções; o padrão do app é usado quando não houver substituição",
      choose: "Escolher pasta",
      options: {
        manual: "Escolher a cada vez",
        fixed: "Pasta fixa",
        project: "Junto ao arquivo de projeto",
      },
    },
    output_folder_open_on_finish: {
      title: "Abrir a pasta de saída após a exportação",
      description: "Abrir automaticamente a pasta de saída após exportar as traduções com sucesso",
    },
  },
  scope: {
    current_project: "Projeto atual",
    default: "Padrão do app",
  },
  feedback: {
    preceding_lines_threshold_invalid:
      "A contagem de entradas de contexto anterior deve ser um número inteiro de 0 a 9999999 …",
    following_lines_threshold_invalid:
      "A contagem de entradas de contexto posterior deve ser um número inteiro de 0 a 9999999 …",
    request_timeout_invalid:
      "O tempo limite de requisição deve ser um número dentro do intervalo válido …",
    project_snapshot_limit_invalid:
      "A quantidade de snapshots automáticos deve ser um número inteiro de 0 a 20 …",
    project_backup_interval_hours_invalid:
      "O intervalo do backup do usuário deve ser um número inteiro de 1 a 24 …",
    pick_backup_directory_failed: "Falha ao escolher a pasta de backup …",
    pick_directory_failed:
      "Falha na seleção da pasta. Escolha novamente a pasta fixa de salvamento …",
    fixed_directory_unavailable:
      "Pasta indisponível. A exportação usará o padrão do app ou a pasta do projeto …",
    backup_directory_unavailable:
      "Pasta de backup indisponível. O backup usará o padrão do app ou a pasta do projeto …",
  },
} satisfies LocaleMessageSchema<typeof zh_cn_function_settings_page>;
