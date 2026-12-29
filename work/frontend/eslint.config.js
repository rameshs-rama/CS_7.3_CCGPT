import js from '@eslint/js';
import globals from 'globals';
import hooks from 'eslint-plugin-react-hooks';
export default [js.configs.recommended,{files:['src/**/*.{js,jsx}'],languageOptions:{globals:globals.browser,parserOptions:{ecmaFeatures:{jsx:true}}},
 plugins:{'react-hooks':hooks,local:{rules:{'jsx-used':{create:c=>({JSXIdentifier(n){c.sourceCode.markVariableAsUsed(n.name,n);}})}}}},
 rules:{...hooks.configs.recommended.rules,'local/jsx-used':'error','no-unused-vars':['error',{argsIgnorePattern:'^_'}]}}];
