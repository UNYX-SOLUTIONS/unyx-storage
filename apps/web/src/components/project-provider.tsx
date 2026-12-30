"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { bffFetch } from "@/lib/bff-client";
import type {
  Paginated,
  Project,
  ProjectDetail,
} from "@/lib/types";

type ProjectRole = "OWNER" | "MANAGER" | "READER";

interface ProjectContextValue {
  projects: Project[];
  activeProject: Project | null;
  role: ProjectRole | null;
  canManage: boolean;
  isOwner: boolean;
  isProjectActive: boolean;
  isLoading: boolean;
  detailLoading: boolean;
  error: unknown;
  refetchProjects: () => Promise<void>;
  setActiveProjectId: (projectId: string) => void;
}

const ACTIVE_PROJECT_KEY = "unyx_active_project_id";

const ProjectContext = createContext<ProjectContextValue | null>(null);

export function useActiveProject(): ProjectContextValue {
  const context = useContext(ProjectContext);
  if (!context) {
    throw new Error("useActiveProject debe usarse dentro de ProjectProvider.");
  }
  return context;
}

function chooseDefaultProject(projects: Project[]): Project {
  const active = projects.filter((project) => project.status === "ACTIVE");
  const altosa = active.find((project) =>
    /altosa/i.test(`${project.name} ${project.slug}`),
  );
  return altosa ?? active[0] ?? projects[0];
}

export function ProjectProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [preferenceLoaded, setPreferenceLoaded] = useState(false);

  const projectsQuery = useQuery({
    queryKey: ["projects"],
    queryFn: () => bffFetch<Paginated<Project>>("/projects?limit=100"),
    staleTime: 30_000,
  });

  const projects = useMemo(
    () => projectsQuery.data?.items ?? [],
    [projectsQuery.data?.items],
  );

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(ACTIVE_PROJECT_KEY);
      if (stored) {
        setSelectedId(stored);
      }
    } catch {
      // localStorage puede no estar disponible; se usa selección por defecto.
    } finally {
      setPreferenceLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (!preferenceLoaded || projects.length === 0) {
      return;
    }
    setSelectedId((current) => {
      if (current && projects.some((project) => project.id === current)) {
        return current;
      }
      return chooseDefaultProject(projects).id;
    });
  }, [preferenceLoaded, projects]);

  useEffect(() => {
    if (!selectedId || projects.length === 0) {
      return;
    }
    if (!projects.some((project) => project.id === selectedId)) {
      return;
    }
    try {
      window.localStorage.setItem(ACTIVE_PROJECT_KEY, selectedId);
    } catch {
      // Sin persistencia local; la selección sigue activa en memoria.
    }
  }, [selectedId, projects]);

  const activeProject = useMemo(
    () => projects.find((project) => project.id === selectedId) ?? null,
    [projects, selectedId],
  );

  const detailQuery = useQuery({
    queryKey: ["project-detail", activeProject?.id],
    queryFn: () => {
      if (!activeProject) {
        throw new Error("Proyecto no seleccionado.");
      }
      return bffFetch<ProjectDetail>(`/projects/${activeProject.id}`);
    },
    enabled: Boolean(activeProject),
    staleTime: 30_000,
  });

  const detail =
    detailQuery.data && detailQuery.data.project.id === activeProject?.id
      ? detailQuery.data
      : null;

  const setActiveProjectId = useCallback(
    (projectId: string) => {
      setSelectedId(projectId);
    },
    [],
  );

  const refetchProjects = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ["projects"] });
    await queryClient.invalidateQueries({ queryKey: ["project-detail"] });
  }, [queryClient]);

  const value = useMemo<ProjectContextValue>(() => {
    const role = detail?.project_role ?? null;
    return {
      projects,
      activeProject,
      role,
      canManage: role === "OWNER" || role === "MANAGER",
      isOwner: role === "OWNER",
      isProjectActive: activeProject?.status === "ACTIVE",
      isLoading:
        projectsQuery.isLoading ||
        !preferenceLoaded ||
        (projects.length > 0 && activeProject === null),
      detailLoading: detailQuery.isLoading || detailQuery.isFetching,
      error: projectsQuery.error ?? detailQuery.error,
      refetchProjects,
      setActiveProjectId,
    };
  }, [
    projects,
    activeProject,
    detail,
    projectsQuery.isLoading,
    projectsQuery.error,
    preferenceLoaded,
    detailQuery.isLoading,
    detailQuery.isFetching,
    detailQuery.error,
    refetchProjects,
    setActiveProjectId,
  ]);

  return (
    <ProjectContext.Provider value={value}>{children}</ProjectContext.Provider>
  );
}
