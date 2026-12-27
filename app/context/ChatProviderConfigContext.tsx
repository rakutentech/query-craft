"use client";

import React, {createContext, useContext, useState, ReactNode, useEffect} from "react";
import Cookies from "js-cookie";

export type ProviderConfig = {
    selectedProvider: "Azure OpenAI" | "Ollama" | "Claude" | "OpenAI";
    config: {
        azure: {
            mode: "Built-in" | "Custom";
            endpoint: string;
            apiKey: string;
            model: string;
            apiVersion: string;
        };
        ollama: {
            type: string;
            endpoint: string;
            apiKey: string;
            model: string;
        };
        claude: {
            mode: "Built-in" | "Custom";
            endpoint: string;
            apiKey: string;
            model: string;
        };
        openai: {
            mode: "Built-in" | "Custom";
            endpoint: string;
            apiKey: string;
            model: string;
        };
    };
};

export const defaultProviderConfig: ProviderConfig = {
    selectedProvider: "Azure OpenAI",
    config: {
        azure: {
            mode: "Built-in",
            endpoint: "",
            apiKey: "",
            model: "",
            apiVersion: "",
        },
        ollama: {
            type: "Local",
            endpoint: "http://127.0.0.1:11434",
            apiKey: "",
            model: "",
        },
        claude: {
            mode: "Built-in",
            endpoint: "",
            apiKey: "",
            model: "",
        },
        openai: {
            mode: "Built-in",
            endpoint: "",
            apiKey: "",
            model: "",
        },
    },
};

const SUPPORTED_PROVIDERS: ProviderConfig["selectedProvider"][] = ["Azure OpenAI", "Ollama", "Claude", "OpenAI"];

// A saved config may name a provider that has since been removed; fall back to the default one.
export const withSupportedProvider = (config: ProviderConfig): ProviderConfig =>
    SUPPORTED_PROVIDERS.includes(config.selectedProvider)
        ? config
        : { ...config, selectedProvider: defaultProviderConfig.selectedProvider };

type ChatProviderConfigContextType = {
    providerConfig: ProviderConfig;
    setProviderConfig: React.Dispatch<React.SetStateAction<ProviderConfig>>;
};

const ChatProviderConfigContext = createContext<ChatProviderConfigContextType | undefined>(undefined);

export const ChatProviderConfigProvider = ({ children }: { children: ReactNode }) => {
    const [providerConfig, setProviderConfig] = useState<ProviderConfig>(defaultProviderConfig);

    useEffect(() => {
        const sessionCookie = decodeURIComponent(Cookies.get("chatProviderConfig") || "");
        if (sessionCookie) {
            setProviderConfig(withSupportedProvider(JSON.parse(sessionCookie)));
        } else {
            setProviderConfig(defaultProviderConfig);
        }
    }, []);

    return (
        <ChatProviderConfigContext.Provider value={{ providerConfig, setProviderConfig }}>
            {children}
        </ChatProviderConfigContext.Provider>
    );
};

export const useChatProviderConfig = () => {
    const context = useContext(ChatProviderConfigContext);
    if (!context) {
        throw new Error("useChatProviderConfig must be used within a ChatProviderConfigProvider");
    }
    return context;
};
