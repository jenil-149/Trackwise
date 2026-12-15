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
      detected_mistakes: {
        Row: {
          confidence: number;
          consecutive_clean_count: number;
          distinct_submission_count: number;
          evidence_entries: Json;
          first_detected_at: string;
          first_submission_id: string;
          id: string;
          last_detected_at: string;
          latest_analysis_id: string;
          latest_submission_id: string;
          occurrence_count: number;
          pattern_code: string;
          status: string;
          transition_history: Json;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          confidence: number;
          consecutive_clean_count?: number;
          distinct_submission_count?: number;
          evidence_entries?: Json;
          first_detected_at?: string;
          first_submission_id: string;
          id?: string;
          last_detected_at?: string;
          latest_analysis_id: string;
          latest_submission_id: string;
          occurrence_count?: number;
          pattern_code: string;
          status: string;
          transition_history?: Json;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          confidence?: number;
          consecutive_clean_count?: number;
          distinct_submission_count?: number;
          evidence_entries?: Json;
          first_detected_at?: string;
          first_submission_id?: string;
          id?: string;
          last_detected_at?: string;
          latest_analysis_id?: string;
          latest_submission_id?: string;
          occurrence_count?: number;
          pattern_code?: string;
          status?: string;
          transition_history?: Json;
          updated_at?: string;
          user_id?: string;
        };
      };
      feedback_labels: {
        Row: {
          consent_for_eval: boolean;
          created_at: string;
          finding_key: string;
          id: string;
          label: string;
          note: string | null;
          target_id: string;
          target_type: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          consent_for_eval?: boolean;
          created_at?: string;
          finding_key?: string;
          id?: string;
          label: string;
          note?: string | null;
          target_id: string;
          target_type: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          consent_for_eval?: boolean;
          created_at?: string;
          finding_key?: string;
          id?: string;
          label?: string;
          note?: string | null;
          target_id?: string;
          target_type?: string;
          updated_at?: string;
          user_id?: string;
        };
      };
      mistake_patterns: {
        Row: {
          category: string;
          code: string;
          created_at: string;
          default_severity: string;
          description: string;
          is_active: boolean;
          label: string;
        };
        Insert: {
          category: string;
          code: string;
          created_at?: string;
          default_severity: string;
          description: string;
          is_active?: boolean;
          label: string;
        };
        Update: {
          category?: string;
          code?: string;
          created_at?: string;
          default_severity?: string;
          description?: string;
          is_active?: boolean;
          label?: string;
        };
      };
      submission_analyses: {
        Row: {
          analyser_version: string;
          code_bytes: number;
          code_sha256: string;
          confidence: number;
          created_at: string;
          features: Json;
          findings: Json;
          id: string;
          language: string;
          limitations: Json;
          line_count: number;
          parse_errors: Json;
          parse_status: string;
          problem_id: string;
          rule_set_version: string;
          submission_id: string;
          user_id: string;
        };
        Insert: {
          analyser_version: string;
          code_bytes: number;
          code_sha256: string;
          confidence: number;
          created_at?: string;
          features?: Json;
          findings?: Json;
          id?: string;
          language: string;
          limitations?: Json;
          line_count: number;
          parse_errors?: Json;
          parse_status: string;
          problem_id: string;
          rule_set_version: string;
          submission_id: string;
          user_id: string;
        };
        Update: {
          analyser_version?: string;
          code_bytes?: number;
          code_sha256?: string;
          confidence?: number;
          created_at?: string;
          features?: Json;
          findings?: Json;
          id?: string;
          language?: string;
          limitations?: Json;
          line_count?: number;
          parse_errors?: Json;
          parse_status?: string;
          problem_id?: string;
          rule_set_version?: string;
          submission_id?: string;
          user_id?: string;
        };
      };
      topic_tag_mappings: {
        Row: {
          concept_id: string | null;
          created_at: string;
          is_active: boolean;
          priority: number;
          provider: string;
          tag_name: string;
          tag_slug: string;
        };
      };
      mastery_evidence_events: {
        Row: {
          concept_id: string | null;
          created_at: string;
          event_at: string;
          id: string;
          payload: Json;
          problem_id: string;
          rule_version: string;
          signal_kind: string;
          source_id: string;
          source_type: string;
          user_id: string;
          weight: number;
        };
      };
      concept_mastery: {
        Row: {
          concept_id: string;
          confidence: number | null;
          created_at: string;
          distinct_problem_count: number;
          evidence_count: number;
          evidence_summary: Json;
          id: string;
          last_assessed_at: string | null;
          mastery_state: string;
          rule_version: string;
          state_version: number;
          unreflected_accepted_count: number;
          updated_at: string;
          user_id: string;
          verified_evidence_count: number;
        };
      };
      concept_mastery_history: {
        Row: {
          concept_id: string;
          concept_mastery_id: string;
          evidence_refs: Json;
          id: string;
          new_state: string;
          previous_state: string | null;
          reason: string;
          recorded_at: string;
          rule_version: string;
          trigger_source_id: string | null;
          trigger_source_type: string | null;
          user_id: string;
        };
      };
      recommendations: {
        Row: {
          action_type: string;
          algorithm_due_at: string | null;
          completed_at: string | null;
          concept_id: string | null;
          created_at: string;
          dedup_key: string;
          evidence_refs: Json;
          id: string;
          is_exploratory: boolean;
          manual_pulled: boolean;
          priority_score: number;
          priority_tier: number;
          problem_id: string | null;
          reason: string;
          scheduled_for_date: string;
          started_at: string | null;
          status: string;
          updated_at: string;
          user_id: string;
        };
      };
      recommendation_outcomes: {
        Row: {
          defer_until: string | null;
          id: string;
          notes: string | null;
          outcome_status: string;
          practice_event_id: string | null;
          recommendation_id: string;
          recorded_at: string;
          skip_reason: string | null;
          submission_id: string | null;
          user_id: string;
        };
      };
      llm_feedback: {
        Row: {
          analysis_id: string;
          code_sha256: string;
          consent_confirmed: boolean;
          correlation_id: string | null;
          created_at: string;
          error_code: string | null;
          feedback: Json | null;
          id: string;
          input_tokens: number | null;
          latency_ms: number | null;
          llm_model_version: string;
          llm_provider: string;
          output_tokens: number | null;
          payload_bytes: number | null;
          prompt_version: string;
          status: string;
          submission_id: string;
          user_id: string;
        };
      };
    };
  };
};
