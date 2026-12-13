export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type Database = {
  __InternalSupabase: {
    PostgrestVersion: "17.1";
  };
  public: {
    Tables: {
      concepts: {
        Row: {
          created_at: string;
          description: string | null;
          id: string;
          key: string;
          name: string;
          parent_id: string | null;
        };
        Insert: {
          created_at?: string;
          description?: string | null;
          id?: string;
          key: string;
          name: string;
          parent_id?: string | null;
        };
        Update: {
          created_at?: string;
          description?: string | null;
          id?: string;
          key?: string;
          name?: string;
          parent_id?: string | null;
        };
      };
      practice_events: {
        Row: {
          can_explain_approach: boolean | null;
          can_explain_complexity: boolean | null;
          can_explain_edge_cases: boolean | null;
          confidence_score: number;
          created_at: string;
          editorial_viewed: boolean;
          external_help_used: boolean;
          hints_used_count: number;
          id: string;
          independence_status: string;
          notes: string | null;
          problem_id: string;
          solution_viewed: boolean;
          submission_id: string | null;
          user_id: string;
        };
        Insert: {
          can_explain_approach?: boolean | null;
          can_explain_complexity?: boolean | null;
          can_explain_edge_cases?: boolean | null;
          confidence_score: number;
          created_at?: string;
          editorial_viewed?: boolean;
          external_help_used?: boolean;
          hints_used_count?: number;
          id?: string;
          independence_status: string;
          notes?: string | null;
          problem_id: string;
          solution_viewed?: boolean;
          submission_id?: string | null;
          user_id: string;
        };
        Update: {
          can_explain_approach?: boolean | null;
          can_explain_complexity?: boolean | null;
          can_explain_edge_cases?: boolean | null;
          confidence_score?: number;
          created_at?: string;
          editorial_viewed?: boolean;
          external_help_used?: boolean;
          hints_used_count?: number;
          id?: string;
          independence_status?: string;
          notes?: string | null;
          problem_id?: string;
          solution_viewed?: boolean;
          submission_id?: string | null;
          user_id?: string;
        };
      };
      problem_concepts: {
        Row: {
          concept_id: string;
          problem_id: string;
          weight: number;
        };
        Insert: {
          concept_id: string;
          problem_id: string;
          weight?: number;
        };
        Update: {
          concept_id?: string;
          problem_id?: string;
          weight?: number;
        };
      };
      problems: {
        Row: {
          created_at: string;
          difficulty: string;
          external_id: string;
          external_url: string | null;
          id: string;
          metadata: Json;
          provider: string;
          slug: string;
          title: string;
          updated_at: string;
        };
        Insert: {
          created_at?: string;
          difficulty?: string;
          external_id: string;
          external_url?: string | null;
          id?: string;
          metadata?: Json;
          provider: string;
          slug: string;
          title: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          difficulty?: string;
          external_id?: string;
          external_url?: string | null;
          id?: string;
          metadata?: Json;
          provider?: string;
          slug?: string;
          title?: string;
          updated_at?: string;
        };
      };
      profiles: {
        Row: {
          created_at: string;
          daily_workload_limit: number;
          display_name: string | null;
          preferred_language: string;
          timezone: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          daily_workload_limit?: number;
          display_name?: string | null;
          preferred_language?: string;
          timezone?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          daily_workload_limit?: number;
          display_name?: string | null;
          preferred_language?: string;
          timezone?: string;
          updated_at?: string;
          user_id?: string;
        };
      };
      submissions: {
        Row: {
          created_at: string;
          external_submission_id: string | null;
          id: string;
          ingestion_status: string;
          language: string;
          metadata: Json;
          outcome: string;
          problem_id: string;
          provider: string;
          submitted_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          external_submission_id?: string | null;
          id?: string;
          ingestion_status?: string;
          language: string;
          metadata?: Json;
          outcome: string;
          problem_id: string;
          provider: string;
          submitted_at: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          external_submission_id?: string | null;
          id?: string;
          ingestion_status?: string;
          language?: string;
          metadata?: Json;
          outcome?: string;
          problem_id?: string;
          provider?: string;
          submitted_at?: string;
          user_id?: string;
        };
      };
      sync_state: {
        Row: {
          cursor: string | null;
          id: string;
          last_error: string | null;
          last_synced_at: string | null;
          provider: string;
          status: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          cursor?: string | null;
          id?: string;
          last_error?: string | null;
          last_synced_at?: string | null;
          provider: string;
          status?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          cursor?: string | null;
          id?: string;
          last_error?: string | null;
          last_synced_at?: string | null;
          provider?: string;
          status?: string;
          updated_at?: string;
          user_id?: string;
        };
      };
      user_problem_status: {
        Row: {
          first_attempted_at: string | null;
          last_attempted_at: string | null;
          mastered_at: string | null;
          problem_id: string;
          status: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          first_attempted_at?: string | null;
          last_attempted_at?: string | null;
          mastered_at?: string | null;
          problem_id: string;
          status?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          first_attempted_at?: string | null;
          last_attempted_at?: string | null;
          mastered_at?: string | null;
          problem_id?: string;
          status?: string;
          updated_at?: string;
          user_id?: string;
        };
      };
    };
  };
};
