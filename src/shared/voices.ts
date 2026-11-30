/** A voice offered for AI dubbing, with ElevenLabs' own sample so it can be heard before choosing. */
export interface VoiceOption {
  id: string
  name: string
  description: string
  labels: string[]
  previewUrl: string
}
